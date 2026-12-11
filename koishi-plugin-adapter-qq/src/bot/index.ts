import { Bot, Context, HTTP, Schema, Universal } from '@satorijs/core'
import { WsClient } from '../ws'
import * as QQ from '../types'
import { QQGuildBot } from './guild'
import { QQMessageEncoder } from '../message'
import { GroupInternal } from '../internal'
import { HttpServer } from '../http'
import { decodeUser } from '../utils'

interface GetAppAccessTokenResult {
  access_token: string
  expires_in: number
}

export class QQBot<C extends Context = Context, T extends QQBot.Config = QQBot.Config> extends Bot<C, T> {
  static MessageEncoder = QQMessageEncoder
  static inject = {
    required: ['http'],
    optional: ['server'],
  }

  public guildBot: QQGuildBot<C>

  internal: GroupInternal
  http: HTTP

  private _token: string
  private _tokenExpiresAt = 0
  private _refreshPromise: Promise<string> | null = null
  private _stopped = false
  private _timer: NodeJS.Timeout

  constructor(ctx: C, config: T) {
    super(ctx, config, 'qq')
    let endpoint = config.endpoint
    if (config.sandbox) {
      endpoint = endpoint.replace(/^(https?:\/\/)/, '$1sandbox.')
    }
    // 如果是 bot 类型, 使用固定 token
    this.http = this.ctx.http.extend({
      endpoint,
      headers: {
        'Authorization': '',
        'X-Union-Appid': this.config.id,
      },
    })

    this.ctx.plugin(QQGuildBot, {
      parent: this,
    })
    this.internal = new GroupInternal(this, () => this.http)
    if (config.protocol === 'websocket') {
      this.ctx.plugin(WsClient, this as any)
    } else {
      this.ctx.plugin(HttpServer, this)
    }
  }

  async initialize() {
    const user = await this.guildBot.internal.getMe()
    // user 在 ws 内设置, http 内未设置, 此处补上
    if (!this.user) this.user = decodeUser(user)
    else Object.assign(this.user, decodeUser(user))
  }

  async stop() {
    this._stopped = true
    clearTimeout(this._timer)
    for (const pending of this.pendingGroupAtMessages.values()) {
      pending.resolve(true)
    }
    this.pendingGroupAtMessages.clear()
    this.seenGroupMessageIds.clear()
    this.guildMemberRequestMap.clear()
    if (this.guildBot) {
      delete this.ctx.bots[this.guildBot.sid]
    }
    await super.stop()
  }

  private _scheduleTokenRefresh(delayMs: number, retryAttempt: number) {
    clearTimeout(this._timer)
    if (this._stopped) return
    this._timer = setTimeout(() => {
      if (this._stopped) return
      this._ensureAccessToken().catch(() => {
        if (this._stopped) return
        const nextDelay = Math.min(60_000, 10_000 * Math.pow(2, Math.min(retryAttempt, 3)))
        this.logger.warn('Scheduling QQ access token refresh retry in %dms', nextDelay)
        this._scheduleTokenRefresh(nextDelay, retryAttempt + 1)
      })
    }, delayMs)
    this._timer.unref?.()
  }

  async _ensureAccessToken(): Promise<string> {
    if (this._refreshPromise) return this._refreshPromise
    const run = (async () => {
      try {
        clearTimeout(this._timer)
        const result = await this.ctx.http<GetAppAccessTokenResult>('https://bots.qq.com/app/getAppAccessToken', {
          method: 'POST',
          data: {
            appId: this.config.id,
            clientSecret: this.config.secret,
          },
        })
        if (!result.data?.access_token) {
          this.logger.warn(`POST https://bots.qq.com/app/getAppAccessToken response: %o, trace id: %s`, result.data, result.headers?.get?.('x-tps-trace-id'))
          throw new Error('failed to refresh access token')
        }
        this._token = result.data.access_token
        const expiresIn = Math.max(60, Number(result.data.expires_in) || 7200)
        const refreshDelayMs = Math.max(10, expiresIn - 40) * 1000
        this._tokenExpiresAt = Date.now() + refreshDelayMs
        this.http.config.headers.Authorization = `QQBot ${this._token}`
        // 在上一个 access_token 接近过期的 40 秒前主动刷新，失败时自动指数退避重试
        this._scheduleTokenRefresh(refreshDelayMs, 0)
        return this._token
      } catch (e) {
        this._token = ''
        this._tokenExpiresAt = 0
        if (this.ctx.http.isError(e) && e.response) {
          this.logger.warn(`POST https://bots.qq.com/app/getAppAccessToken response: %o, trace id: %s`, e.response.data, e.response.headers?.get?.('x-tps-trace-id'))
        } else {
          this.logger.warn('Failed to refresh QQ access token: %s', (e as Error)?.message || e)
        }
        throw e
      } finally {
        this._refreshPromise = null
      }
    })()
    this._refreshPromise = run
    return run
  }

  async getAccessToken() {
    if (!this._token || (this._tokenExpiresAt && Date.now() >= this._tokenExpiresAt)) {
      await this._ensureAccessToken()
    }
    return this._token
  }

  async getLogin() {
    return this.toJSON()
  }

  async createDirectChannel(id: string) {
    return { id, type: Universal.Channel.Type.DIRECT }
  }

  async deleteMessage(channelId: string, messageId: string): Promise<void> {
    if (channelId.startsWith('private:')) {
      await this.internal.deletePrivateMessage(channelId.slice(8), messageId)
      return
    }
    try {
      await this.internal.deleteMessage(channelId, messageId)
    } catch (groupErr) {
      try {
        await this.internal.deletePrivateMessage(channelId, messageId)
      } catch {
        throw groupErr
      }
    }
  }

  async getGuild(guildId: string): Promise<Universal.Guild> {
    const data = await this.internal.getGuildInfo(guildId)
    return { id: data.group_openid, name: data.group_name }
  }

  async getGuildMember(guildId: string, userId: string): Promise<Universal.GuildMember> {
    const data = await this.internal.getGuildMember(guildId, userId)
    return {
      user: { id: data.member_openid, name: data.username, isBot: data.bot, avatar: `https://q.qlogo.cn/qqapp/${this.config.id}/${data.member_openid}/640` },
      name: data.username,
      roles: data.member_role ? [{ id: data.member_role }] : [],
      joinedAt: data.joined_at ? new Date(data.joined_at).getTime() : undefined,
    }
  }

  async getGuildMemberList(guildId: string, next?: string): Promise<Universal.List<Universal.GuildMember>> {
    const data = next
      ? await this.internal.getGuildMemberList(guildId, { cursor: next })
      : await this.internal.getGuildMemberList(guildId)
    const members = Array.isArray(data?.members) ? data.members : []
    return {
      data: members.map((m) => ({
        user: {
          id: m.member_openid,
          name: m.username,
          isBot: m.bot,
          avatar: `https://q.qlogo.cn/qqapp/${this.config.id}/${m.member_openid}/640`,
        },
        name: m.username,
        roles: m.member_role ? [{ id: m.member_role }] : [],
        joinedAt: m.joined_at ? new Date(m.joined_at).getTime() : undefined,
      })),
      next: data?.next_cursor || undefined,
    }
  }

  async muteGuildMember(guildId: string, userId: string, duration: number): Promise<void> {
    const ms = Math.max(0, Number(duration) || 0)
    if (ms <= 0) {
      await this.internal.updateRestrictChatSetting(guildId, {
        members: [{
          op: 'del',
          member_openid: userId,
        }],
      })
      return
    }
    const maxMuteMs = 30 * 24 * 60 * 60 * 1000
    const expireAt = new Date(Date.now() + Math.min(ms, maxMuteMs)).toISOString()
    try {
      await this.internal.updateRestrictChatSetting(guildId, {
        members: [{
          op: 'add',
          member_openid: userId,
          mute_expire_at: expireAt,
        }],
      })
    } catch (addErr) {
      // Member may already be muted; retry with update so extending mute duration works cleanly
      try {
        await this.internal.updateRestrictChatSetting(guildId, {
          members: [{
            op: 'update',
            member_openid: userId,
            mute_expire_at: expireAt,
          }],
        })
      } catch {
        throw addErr
      }
    }
  }

  async muteGuildAll(guildId: string, enabled: boolean): Promise<void> {
    await this.internal.updateRestrictChatSetting(guildId, {
      global_rule: {
        mode: enabled ? 'always' : 'none',
      },
    })
  }

  async kickGuildMember(guildId: string, userId: string): Promise<void> {
    const res = await this.internal.batchRemoveGuildMembers(guildId, {
      member_openids: [userId],
    })
    if (res?.remove_members_result && res.remove_members_result !== 'success') {
      throw new Error(`batch_remove_members failed: ${res.remove_members_result}`)
    }
  }

  async kickGuildMembers(guildId: string, userIds: string[]): Promise<void> {
    const cleaned = userIds.map(id => String(id || '').trim()).filter(Boolean)
    for (let i = 0; i < cleaned.length; i += 20) {
      const res = await this.internal.batchRemoveGuildMembers(guildId, {
        member_openids: cleaned.slice(i, i + 20),
      })
      if (res?.remove_members_result && res.remove_members_result !== 'success') {
        throw new Error(`batch_remove_members failed: ${res.remove_members_result}`)
      }
    }
  }

  public guildMemberRequestMap = new Map<string, { guildId: string; userId: string }>()
  public seenGroupMessageIds = new Map<string, { atHandled: boolean; ts: number; richPayload?: QQ.UserMessage }>()
  public pendingGroupAtMessages = new Map<string, { resolve: (superseded: boolean) => void; timer: NodeJS.Timeout }>()
  public groupAtMergeWindowMs = 200

  private _pruneSeenGroupMessageIds(now: number, ttlMs: number) {
    if (this.seenGroupMessageIds.size <= 1000) return
    for (const [k, entry] of this.seenGroupMessageIds.entries()) {
      if (now - entry.ts >= ttlMs) this.seenGroupMessageIds.delete(k)
    }
    while (this.seenGroupMessageIds.size > 2000) {
      const oldestKey = this.seenGroupMessageIds.keys().next().value
      if (oldestKey === undefined) break
      this.seenGroupMessageIds.delete(oldestKey)
    }
  }

  getSeenGroupMessage(messageId?: string, ttlMs = 60_000) {
    if (!messageId) return undefined
    const entry = this.seenGroupMessageIds.get(messageId)
    if (!entry) return undefined
    if (Date.now() - entry.ts >= ttlMs) {
      this.seenGroupMessageIds.delete(messageId)
      return undefined
    }
    return entry
  }

  markSeenGroupMessage(messageId?: string, atHandled = false, richPayload?: QQ.UserMessage, ttlMs = 60_000) {
    if (!messageId) return
    const now = Date.now()
    this.seenGroupMessageIds.set(messageId, {
      atHandled: Boolean(atHandled),
      ts: now,
      richPayload: atHandled ? undefined : richPayload,
    })
    this._pruneSeenGroupMessageIds(now, ttlMs)
  }

  waitForGroupMessageMerge(messageId?: string): Promise<boolean> {
    if (!messageId || this._stopped || this.groupAtMergeWindowMs <= 0) {
      return Promise.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingGroupAtMessages.delete(messageId)
        resolve(false)
      }, this.groupAtMergeWindowMs)
      timer.unref?.()
      this.pendingGroupAtMessages.set(messageId, {
        resolve: (superseded: boolean) => {
          clearTimeout(timer)
          this.pendingGroupAtMessages.delete(messageId)
          resolve(superseded)
        },
        timer,
      })
    })
  }

  claimPendingGroupAtMessage(messageId?: string): boolean {
    if (!messageId) return false
    const pending = this.pendingGroupAtMessages.get(messageId)
    if (!pending) return false
    pending.resolve(true)
    return true
  }

  isDuplicateGroupMessage(
    messageId?: string,
    isAtEvent = false,
    hasAtSelf = false,
    ttlMs = 60_000,
    richPayload?: QQ.UserMessage,
  ): boolean {
    if (!messageId) return false
    const now = Date.now()
    const prev = this.seenGroupMessageIds.get(messageId)
    if (prev && now - prev.ts < ttlMs) {
      // If GROUP_MESSAGE_CREATE arrived first without an @bot mention, still allow the matching
      // GROUP_AT_MESSAGE_CREATE through so @bot commands/AI are not dropped due to event reordering.
      if (isAtEvent && !prev.atHandled) {
        prev.atHandled = true
        prev.richPayload = undefined
        prev.ts = now
        return false
      }
      return true
    }
    const atHandled = Boolean(isAtEvent || hasAtSelf)
    this.seenGroupMessageIds.set(messageId, {
      atHandled,
      ts: now,
      richPayload: atHandled ? undefined : richPayload,
    })
    this._pruneSeenGroupMessageIds(now, ttlMs)
    return false
  }
  async handleGuildMemberRequest(messageId: string, approve: boolean, comment?: string): Promise<void> {
    const request = this.guildMemberRequestMap.get(messageId)
    if (!request) throw new Error('join request not found')
    await this.internal.approveGuildJoinRequest(request.guildId, request.userId, {
      op: approve ? 'approve' : 'decline',
      join_request_id: messageId,
      reject_reason: comment,
    })
    this.guildMemberRequestMap.delete(messageId)
  }
}

export namespace QQBot {
  export interface BaseConfig extends QQ.Options {
    intents?: number
    retryWhen: number[]
    manualAcknowledge: boolean
    protocol: 'websocket' | 'webhook'
    path?: string
    uploadThreshold: number
    markdownVerifyImage: boolean
  }

  export type Config = BaseConfig & (HttpServer.Options | WsClient.Options)

  export const Config: Schema<Config> = Schema.intersect([
    Schema.object({
      id: Schema.string().description('机器人 id。').required(),
      secret: Schema.string().description('机器人密钥。').role('secret'),
      type: Schema.union(['public', 'private'] as const).description('机器人类型。').required(),
      sandbox: Schema.boolean().description('是否开启沙箱模式。').default(false),
      endpoint: Schema.string().role('link').description('要连接的服务器地址。').default('https://api.bot.qq.com/'),
      intents: Schema.bitset(QQ.Intents).description('需要订阅的机器人事件。'),
      retryWhen: Schema.array(Number).description('发送消息遇到平台错误码时重试。').default([]),
      protocol: Schema.union(['websocket', 'webhook']).description('选择要使用的协议。').default('websocket'),
    }),
    Schema.union([
      WsClient.Options,
      HttpServer.Options,
    ]),
    Schema.object({
      manualAcknowledge: Schema.boolean().description('手动响应回调消息。').default(false),
      uploadThreshold: Schema.natural().role('ms').description('超过该大小的文件将使用分片上传。').default(3 * 1000 * 1000),
      markdownVerifyImage: Schema.boolean().description('在 Markdown 图片转存失败时报错。').default(false),
    }).description('高级设置'),
  ] as const)
}
