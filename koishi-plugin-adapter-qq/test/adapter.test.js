'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

function loadBuiltAdapter() {
  const makeSchema = (meta = {}) => {
    const chain = {
      _meta: meta,
      description() { return chain },
      required() { return chain },
      default() { return chain },
      role() { return chain },
    }
    return chain
  }
  const fakeSatori = {
    Bot: class Bot {
      constructor(ctx, config, platform) {
        this.ctx = ctx
        this.config = config
        this.platform = platform
        this.logger = { info() {}, warn() {}, error() {}, debug() {} }
      }
      session() {
        const self = this
        const s = {
          event: {},
          get selfId() { return self.selfId },
          setInternal(key, val) { s[key] = val },
          get guildId() { return s.event.guild?.id },
          set guildId(id) { s.event.guild = { ...s.event.guild, id } },
          get channelId() { return s.event.channel?.id },
          set channelId(id) { s.event.channel = { ...s.event.channel, id } },
          get userId() { return s.event.user?.id },
          set userId(id) { s.event.user = { ...s.event.user, id } },
          get timestamp() { return s.event.timestamp },
          set timestamp(v) { s.event.timestamp = v },
          get elements() { return s.event.message?.elements },
          set elements(v) { s.event.message = { ...s.event.message, elements: v } },
          get content() { return s.event.message?.content },
          set content(v) { s.event.message = { ...s.event.message, content: v } },
        }
        return s
      }
      toJSON() { return {} }
      async stop() {}
    },
    Adapter: Object.assign(class Adapter {}, {
      WsClient: class WsClient {},
      WsClientConfig: makeSchema({ kind: 'ws' }),
    }),
    MessageEncoder: class MessageEncoder {},
    Binary: { fromHex: (s) => Buffer.from(s, 'hex'), toHex: (b) => Buffer.from(b).toString('hex') },
    Universal: {
      Channel: { Type: { TEXT: 0, DIRECT: 1, CATEGORY: 2, VOICE: 3 } },
      Status: { ONLINE: 1, OFFLINE: 0 },
    },
    Schema: {
      intersect: () => makeSchema(),
      union: () => makeSchema(),
      object: () => makeSchema(),
      string: () => makeSchema(),
      boolean: () => makeSchema(),
      natural: () => makeSchema(),
      array: () => makeSchema(),
      const: () => makeSchema(),
      bitset: () => makeSchema(),
    },
    h: Object.assign(
      (type, attrs, children) => ({ type, attrs: attrs || {}, children: children || [], toString() { return `<${type}/>` } }),
      {
        text: (content) => ({ type: 'text', attrs: { content }, toString() { return content } }),
        at: (id, extra) => ({
          type: 'at',
          attrs: typeof id === 'object' ? id : { id, ...(extra || {}) },
          toString() {
            const a = typeof id === 'object' ? id : { id, ...(extra || {}) }
            return a.id ? `<at id="${a.id}"/>` : '<at/>'
          },
        }),
        image: (src, attrs) => ({ type: 'img', attrs: { src, ...attrs }, toString() { return '<img/>' } }),
        file: (src, attrs) => ({ type: 'file', attrs: { src, ...attrs }, toString() { return '<file/>' } }),
        audio: (src) => ({ type: 'audio', attrs: { src }, toString() { return '<audio/>' } }),
        video: (src, attrs) => ({ type: 'video', attrs: { src, ...attrs }, toString() { return '<video/>' } }),
        transform: (els, rules = {}) => {
          const out = []
          for (const el of els || []) {
            const fn = rules[el?.type]
            if (typeof fn === 'function') {
              const res = fn(el.attrs || {}, el.children || [])
              if (Array.isArray(res)) out.push(...res)
              else if (res) out.push(res)
            } else {
              out.push(el)
            }
          }
          return out
        },
        parse: (s) => [{ type: 'text', attrs: { content: s } }],
        unescape: (s) => s,
      }
    ),
    makeArray: (v) => (Array.isArray(v) ? v : v == null ? [] : [v]),
  }

  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === '@satorijs/core') return fakeSatori
    return origLoad.call(this, request, parent, isMain)
  }
  try {
    delete require.cache[require.resolve('../lib/index.cjs')]
    return require('../lib/index.cjs')
  } finally {
    Module._load = origLoad
  }
}

function makeFakeBot(QQBot) {
  const requests = []
  const fakeHttp = async (url, config) => {
    requests.push({ url, method: config.method, data: config.data, params: config.params })
    if (fakeHttp._handler) return fakeHttp._handler(url, config)
    return { data: {}, headers: new Headers() }
  }
  fakeHttp.config = { headers: {} }
  fakeHttp.extend = () => fakeHttp
  fakeHttp.isError = () => false
  const fakeCtx = {
    http: fakeHttp,
    plugin() {},
    bots: {},
  }
  const bot = new QQBot(fakeCtx, {
    id: '102075355',
    secret: 'test_secret',
    type: 'public',
    sandbox: false,
    endpoint: 'https://api.bot.qq.com/',
    protocol: 'webhook',
    path: '/qq',
  })
  bot.selfId = '102075355'
  bot.guildBot = {
    platform: 'qqguild',
    session() {
      const s = { event: {}, setInternal(key, val) { s[key] = val } }
      return s
    },
  }
  return { bot, requests, fakeHttp }
}

test('QQBot supports group recall with real error preservation, mute add/update/unmute/all, and batch kick', async () => {
  const { QQBot } = loadBuiltAdapter()
  const { bot, requests, fakeHttp } = makeFakeBot(QQBot)

  // 1. deleteMessage calls DELETE /v2/groups/{id}/messages/{msgId}
  await bot.deleteMessage('GROUP_1', 'MSG_1')
  assert.equal(requests[0].method, 'DELETE')
  assert.equal(requests[0].url, '/v2/groups/GROUP_1/messages/MSG_1')

  // 2. deleteMessage with private: prefix routes directly to private endpoint
  await bot.deleteMessage('private:USER_1', 'MSG_2')
  assert.equal(requests[1].method, 'DELETE')
  assert.equal(requests[1].url, '/v2/users/USER_1/messages/MSG_2')

  // 3. deleteMessage preserves original group error when private fallback also fails
  fakeHttp._handler = async (url) => {
    if (url.includes('/groups/')) throw new Error('306004 group recall forbidden')
    throw new Error('invalid user openid')
  }
  await assert.rejects(
    bot.deleteMessage('GROUP_1', 'MSG_OLD'),
    /306004 group recall forbidden/
  )
  fakeHttp._handler = null

  // 4. muteGuildMember: add -> fallback to update if already muted -> del when duration=0
  requests.length = 0
  await bot.muteGuildMember('GROUP_1', 'MEMBER_1', 60_000)
  assert.equal(requests[0].method, 'POST')
  assert.equal(requests[0].url, '/v2/groups/GROUP_1/restrict_chat_setting')
  assert.equal(requests[0].data.members[0].op, 'add')
  assert.equal(requests[0].data.members[0].member_openid, 'MEMBER_1')
  assert.ok(requests[0].data.members[0].mute_expire_at)

  // Fallback to 'update' if 'add' rejects
  requests.length = 0
  fakeHttp._handler = async (_url, cfg) => {
    if (cfg.data?.members?.[0]?.op === 'add') throw new Error('member already muted')
    return { data: {}, headers: new Headers() }
  }
  await bot.muteGuildMember('GROUP_1', 'MEMBER_1', 120_000)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].data.members[0].op, 'add')
  assert.equal(requests[1].data.members[0].op, 'update')
  fakeHttp._handler = null

  // Unmute with duration=0
  requests.length = 0
  await bot.muteGuildMember('GROUP_1', 'MEMBER_1', 0)
  assert.equal(requests[0].data.members[0].op, 'del')
  assert.equal(requests[0].data.members[0].mute_expire_at, undefined)

  // 5. muteGuildAll toggles global_rule.mode
  requests.length = 0
  await bot.muteGuildAll('GROUP_1', true)
  assert.deepEqual(requests[0].data, { global_rule: { mode: 'always' } })
  await bot.muteGuildAll('GROUP_1', false)
  assert.deepEqual(requests[1].data, { global_rule: { mode: 'none' } })

  // 6. kickGuildMember & kickGuildMembers (chunked by 20 per Tencent API limit)
  requests.length = 0
  await bot.kickGuildMember('GROUP_1', 'BAD_USER_1')
  assert.equal(requests[0].method, 'POST')
  assert.equal(requests[0].url, '/v2/groups/GROUP_1/batch_remove_members')
  assert.deepEqual(requests[0].data, { member_openids: ['BAD_USER_1'] })

  requests.length = 0
  const manyUsers = Array.from({ length: 25 }, (_, i) => `U_${i}`)
  await bot.kickGuildMembers('GROUP_1', manyUsers)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].data.member_openids.length, 20)
  assert.equal(requests[1].data.member_openids.length, 5)

  // kickGuildMember throws when Tencent returns HTTP 200 with non-success remove_members_result
  fakeHttp._handler = async () => ({ data: { remove_members_result: 'fail' }, headers: new Headers() })
  await assert.rejects(
    bot.kickGuildMember('GROUP_1', 'BAD_USER_2'),
    /batch_remove_members failed: fail/
  )
  fakeHttp._handler = null

  // 7. getGuildMemberList fetches /v2/groups/{id}/members with cursor pagination
  requests.length = 0
  fakeHttp._handler = async (_url, cfg) => {
    if (!cfg.params?.cursor) {
      return {
        data: {
          members: [
            { member_openid: 'MEM_1', username: '张三', member_role: 'owner', bot: false, joined_at: '2026-01-01T00:00:00Z' },
          ],
          next_cursor: 'CUR_2',
        },
        headers: new Headers(),
      }
    }
    return {
      data: {
        members: [
          { member_openid: 'MEM_2', username: '李四', member_role: 'member', bot: false, joined_at: '2026-01-02T00:00:00Z' },
        ],
        next_cursor: '',
      },
      headers: new Headers(),
    }
  }
  const page1 = await bot.getGuildMemberList('GROUP_1')
  assert.equal(requests[0].method, 'GET')
  assert.equal(requests[0].url, '/v2/groups/GROUP_1/members')
  assert.equal(requests[0].params, undefined)
  assert.equal(page1.data.length, 1)
  assert.equal(page1.data[0].user.id, 'MEM_1')
  assert.equal(page1.data[0].user.name, '张三')
  assert.equal(page1.data[0].roles[0].id, 'owner')
  assert.equal(page1.next, 'CUR_2')

  const page2 = await bot.getGuildMemberList('GROUP_1', page1.next)
  assert.deepEqual(requests[1].params, { cursor: 'CUR_2' })
  assert.equal(page2.data[0].user.id, 'MEM_2')
  assert.equal(page2.next, undefined)
  fakeHttp._handler = null
})

test('adaptSession fixes GROUP_MESSAGE_CREATE, GROUP_ADD_ROBOT, FRIEND_ADD, and GROUP_MEMBER_ADD channelId/isDirect/timestamp', async () => {
  const { QQBot, adaptSession, normalizeEventTimestamp } = loadBuiltAdapter()
  const { bot } = makeFakeBot(QQBot)

  // Timestamp normalization converts Unix seconds to ms so QQMessageEncoder attaches event_id within 5 min TTL
  const secNow = Math.floor(Date.now() / 1000)
  assert.equal(normalizeEventTimestamp(secNow), secNow * 1000)
  assert.equal(normalizeEventTimestamp(secNow * 1000), secNow * 1000)

  // 1a. Normal order: GROUP_AT_MESSAGE_CREATE arrives first -> GROUP_MESSAGE_CREATE is deduplicated
  const atFirst = await adaptSession(bot, {
    op: 0,
    s: 1,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_MSG_AT_FIRST',
    d: {
      id: 'MSG_100',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_OPENID_1',
      group_openid: 'GRP_OPENID_1',
      author: { id: 'USER_OPENID_1', member_openid: 'USER_OPENID_1' },
    },
  })
  assert.equal(atFirst.type, 'message')
  assert.equal(atFirst.isDirect, false)
  assert.equal(atFirst.channelId, 'GRP_OPENID_1')
  assert.equal(atFirst.elements[0].type, 'at')
  assert.equal(atFirst.elements[0].attrs.id, '102075355')
  assert.ok(atFirst.content.includes('<at id="102075355"/>'))

  const dupGroupAfterAt = await adaptSession(bot, {
    op: 0,
    s: 1,
    t: 'GROUP_MESSAGE_CREATE',
    id: 'EVT_MSG_GRP_DUP',
    d: {
      id: 'MSG_100',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_OPENID_1',
      group_openid: 'GRP_OPENID_1',
      author: { id: 'USER_OPENID_1', member_openid: 'USER_OPENID_1' },
    },
  })
  assert.equal(dupGroupAfterAt, undefined)

  // 1b. Reversed order without mentions.is_you: GROUP_MESSAGE_CREATE first -> GROUP_AT_MESSAGE_CREATE is allowed through so @bot is not lost
  const grpFirstNoMention = await adaptSession(bot, {
    op: 0,
    s: 1,
    t: 'GROUP_MESSAGE_CREATE',
    id: 'EVT_MSG_REV_1',
    d: {
      id: 'MSG_101',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_OPENID_1',
      group_openid: 'GRP_OPENID_1',
      author: { id: 'USER_OPENID_1', member_openid: 'USER_OPENID_1' },
    },
  })
  assert.equal(grpFirstNoMention.type, 'message')
  assert.equal(grpFirstNoMention.isDirect, false)
  assert.equal(grpFirstNoMention.channelId, 'GRP_OPENID_1')

  const atAfterUnmentionedGroup = await adaptSession(bot, {
    op: 0,
    s: 1,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_MSG_REV_2',
    d: {
      id: 'MSG_101',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_OPENID_1',
      group_openid: 'GRP_OPENID_1',
      author: { id: 'USER_OPENID_1', member_openid: 'USER_OPENID_1' },
    },
  })
  assert.ok(atAfterUnmentionedGroup, 'GROUP_AT_MESSAGE_CREATE should pass when prior GROUP_MESSAGE_CREATE had no @self')
  assert.equal(atAfterUnmentionedGroup.elements[0].type, 'at')
  assert.equal(atAfterUnmentionedGroup.elements[0].attrs.id, '102075355')

  // A third duplicate GROUP_AT_MESSAGE_CREATE with the same id IS deduplicated
  const thirdDup = await adaptSession(bot, {
    op: 0,
    s: 1,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_MSG_REV_3',
    d: {
      id: 'MSG_101',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_OPENID_1',
      group_openid: 'GRP_OPENID_1',
      author: { id: 'USER_OPENID_1', member_openid: 'USER_OPENID_1' },
    },
  })
  assert.equal(thirdDup, undefined)

  // 2. GROUP_ADD_ROBOT sets channelId, isDirect=false, ms timestamp, and preserves qq.id (event_id)
  const botAdded = await adaptSession(bot, {
    op: 0,
    s: 2,
    t: 'GROUP_ADD_ROBOT',
    id: 'ROBOT1.0_EVENT_GROUP_ADD',
    d: {
      group_openid: 'GRP_OPENID_2',
      op_member_openid: 'ADMIN_OPENID_1',
      timestamp: secNow,
    },
  })
  assert.equal(botAdded.type, 'guild-added')
  assert.equal(botAdded.guildId, 'GRP_OPENID_2')
  assert.equal(botAdded.channelId, 'GRP_OPENID_2')
  assert.equal(botAdded.isDirect, false)
  assert.equal(botAdded.timestamp, secNow * 1000)
  assert.equal(botAdded.qq.id, 'ROBOT1.0_EVENT_GROUP_ADD')

  // 3. FRIEND_ADD sets channelId, isDirect=true, ms timestamp, and preserves qq.id (event_id)
  const friendAdded = await adaptSession(bot, {
    op: 0,
    s: 3,
    t: 'FRIEND_ADD',
    id: 'ROBOT1.0_EVENT_FRIEND_ADD',
    d: {
      openid: 'FRIEND_OPENID_1',
      timestamp: secNow,
    },
  })
  assert.equal(friendAdded.type, 'friend-added')
  assert.equal(friendAdded.userId, 'FRIEND_OPENID_1')
  assert.equal(friendAdded.channelId, 'FRIEND_OPENID_1')
  assert.equal(friendAdded.isDirect, true)
  assert.equal(friendAdded.timestamp, secNow * 1000)
  assert.equal(friendAdded.qq.id, 'ROBOT1.0_EVENT_FRIEND_ADD')

  // 4. GROUP_MEMBER_ADD sets channelId, isDirect=false, ms timestamp, and preserves qq.id (event_id)
  const memberAdded = await adaptSession(bot, {
    op: 0,
    s: 4,
    t: 'GROUP_MEMBER_ADD',
    id: 'ROBOT1.0_EVENT_MEMBER_ADD',
    d: {
      group_openid: 'GRP_OPENID_3',
      member_openid: 'NEW_MEMBER_1',
      timestamp: secNow,
    },
  })
  assert.equal(memberAdded.type, 'guild-member-added')
  assert.equal(memberAdded.guildId, 'GRP_OPENID_3')
  assert.equal(memberAdded.channelId, 'GRP_OPENID_3')
  assert.equal(memberAdded.userId, 'NEW_MEMBER_1')
  assert.equal(memberAdded.isDirect, false)
  assert.equal(memberAdded.timestamp, secNow * 1000)
  assert.equal(memberAdded.qq.id, 'ROBOT1.0_EVENT_MEMBER_ADD')
})

test('QQBot token refresh clears stale token on failure and recovers cleanly on retry without unhandled rejection', async () => {
  const { QQBot } = loadBuiltAdapter()
  const { bot, fakeHttp } = makeFakeBot(QQBot)
  let calls = 0
  fakeHttp._handler = async () => {
    calls += 1
    if (calls === 1) {
      throw new Error('temporary network timeout')
    }
    return {
      data: { access_token: `tok_${calls}`, expires_in: 7200 },
      headers: new Headers(),
    }
  }

  await assert.rejects(bot.getAccessToken(), /temporary network timeout/)
  const recovered = await bot.getAccessToken()
  assert.equal(recovered, 'tok_2')
  assert.equal(fakeHttp.config.headers.Authorization, 'QQBot tok_2')

  // Simulate background refresh failure via _scheduleTokenRefresh: must NOT throw unhandled rejection
  calls = 0
  fakeHttp._handler = async () => {
    calls += 1
    if (calls === 1) throw new Error('502 bad gateway')
    return { data: { access_token: 'tok_recovered', expires_in: 7200 }, headers: new Headers() }
  }
  bot._scheduleTokenRefresh(5, 0)
  await new Promise((r) => setTimeout(r, 30))
  // After failed refresh, stale token was cleared so on-demand getAccessToken fetches fresh token
  const fresh = await bot.getAccessToken()
  assert.equal(fresh, 'tok_recovered')
  await bot.stop()
})

test('QUOTE message preserves quoted author openid/name and shared webhook path passes through unmatched X-Bot-Appid', async () => {
  const { QQ, QQBot, adaptSession } = loadBuiltAdapter()
  const { bot } = makeFakeBot(QQBot)

  // 1. QUOTE message extracts quote.user.id, quote.user.name, quote.id, quote.content
  const quoteSession = await adaptSession(bot, {
    op: 0,
    s: 5,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_QUOTE_1',
    d: {
      id: 'MSG_QUOTE_1',
      content: ' 禁言 10m',
      message_type: QQ.Message.Type.QUOTE,
      timestamp: new Date().toISOString(),
      group_id: 'GRP_Q',
      group_openid: 'GRP_Q',
      author: { id: 'ADMIN_1', member_openid: 'ADMIN_1', member_role: 'admin' },
      msg_elements: [
        {
          msg_idx: 'ORIG_MSG_1',
          content: '发一条违规消息',
          author: { member_openid: 'TARGET_OPENID_99', username: '捣乱者' },
        },
      ],
    },
  })
  assert.equal(quoteSession.event.message.quote.id, 'ORIG_MSG_1')
  assert.equal(quoteSession.event.message.quote.user.id, 'TARGET_OPENID_99')
  assert.equal(quoteSession.event.message.quote.user.name, '捣乱者')
  assert.equal(quoteSession.event.message.quote.member.nick, '捣乱者')
  assert.ok(quoteSession.event.message.quote.content.includes('违规消息'))

  // 2. Two independent QQBot webhook servers sharing /qq route by X-Bot-Appid via next()
  const routes = []
  const pluginCaptures = []
  const makeMultiBot = (id, secret) => {
    const fakeHttp = async () => ({ data: { access_token: `tok_${id}`, expires_in: 7200 }, headers: new Headers() })
    fakeHttp.config = { headers: {} }
    fakeHttp.extend = () => fakeHttp
    fakeHttp.isError = () => false
    const ctx = {
      http: fakeHttp,
      server: { post(path, handler) { routes.push({ path, handler }) } },
      plugin(Plugin, arg) { pluginCaptures.push({ Plugin, arg }) },
      bots: {},
    }
    const b = new QQBot(ctx, {
      id,
      secret,
      type: 'public',
      sandbox: false,
      endpoint: 'https://api.bot.qq.com/',
      protocol: 'webhook',
      path: '/qq',
    })
    b.initialize = async () => {}
    b.online = () => {}
    return b
  }

  const bot1 = makeMultiBot('APP_1', 'secret_1_aaaaaaaaaaaaaaaaaaaaaa')
  const bot2 = makeMultiBot('APP_2', 'secret_2_bbbbbbbbbbbbbbbbbbbbbb')
  const httpCaptures = pluginCaptures.filter((p) => p.Plugin && p.Plugin.prototype && typeof p.Plugin.prototype.connect === 'function')
  assert.equal(httpCaptures.length, 2)
  const server1 = new httpCaptures[0].Plugin()
  server1.bots = [bot1]
  await server1.connect(bot1)
  const server2 = new httpCaptures[1].Plugin()
  server2.bots = [bot2]
  await server2.connect(bot2)
  assert.equal(routes.length, 2)

  const dispatchPost = async (appId, payload) => {
    const koaCtx = {
      status: 404,
      body: undefined,
      request: { body: payload, header: {} },
      get(name) { return name.toLowerCase() === 'x-bot-appid' ? appId : '' },
    }
    let idx = 0
    const runNext = async () => {
      if (idx >= routes.length) return
      const fn = routes[idx++].handler
      await fn(koaCtx, runNext)
    }
    await runNext()
    return koaCtx
  }

  // Request for APP_2 passes through bot1's handler and is signed by bot2
  const res2 = await dispatchPost('APP_2', { op: 13, d: { event_ts: '123456', plain_token: 'tok_2' } })
  assert.equal(res2.status, 200)
  assert.equal(res2.body.plain_token, 'tok_2')
  assert.ok(typeof res2.body.signature === 'string' && res2.body.signature.length > 10)

  // Request for unknown AppID returns 403
  const resUnknown = await dispatchPost('APP_UNKNOWN', { op: 13, d: { event_ts: '123456', plain_token: 'tok_x' } })
  assert.equal(resUnknown.status, 403)

  await bot1.stop()
  await bot2.stop()
})

test('adaptSession merges racing GROUP_AT_MESSAGE_CREATE with richer GROUP_MESSAGE_CREATE and preserves mentions/roles/quotes', async () => {
  const { QQ, QQBot, adaptSession } = loadBuiltAdapter()
  const { bot } = makeFakeBot(QQBot)
  bot.groupAtMergeWindowMs = 60

  const botOpenId = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  const targetOpenId = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
  const adminOpenId = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

  // 1. Race case: stripped GROUP_AT_MESSAGE_CREATE arrives FIRST, rich GROUP_MESSAGE_CREATE arrives 15ms later
  const atPromise = adaptSession(bot, {
    op: 0,
    s: 10,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_RACE_AT',
    d: {
      id: 'MSG_RACE_1',
      content: ' 禁言  10m',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  // Duplicate webhook retry of GROUP_AT_MESSAGE_CREATE while waiting is immediately dropped
  const dupAtWhileWaiting = await adaptSession(bot, {
    op: 0,
    s: 10,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_RACE_AT_DUP',
    d: {
      id: 'MSG_RACE_1',
      content: ' 禁言  10m',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  assert.equal(dupAtWhileWaiting, undefined)

  await new Promise((r) => setTimeout(r, 15))
  const groupRes = await adaptSession(bot, {
    op: 0,
    s: 11,
    t: 'GROUP_MESSAGE_CREATE',
    id: 'EVT_RACE_GRP',
    d: {
      id: 'MSG_RACE_1',
      content: `<@${botOpenId}> 禁言 <@${targetOpenId}> 10m`,
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId, username: '群管A', member_nickname: '大管家', member_role: 'admin' },
      mentions: [
        { member_openid: botOpenId, is_you: true },
        { member_openid: targetOpenId, username: '张三', member_nickname: '群里张三' },
      ],
    },
  })
  const atRes = await atPromise

  assert.equal(atRes, undefined, 'stripped GROUP_AT_MESSAGE_CREATE should yield to rich GROUP_MESSAGE_CREATE')
  assert.ok(groupRes, 'rich GROUP_MESSAGE_CREATE should emit the merged session')
  assert.equal(groupRes.elements.some((e) => e.type === 'at' && e.attrs.id === '102075355'), true)
  const targetAt = groupRes.elements.find((e) => e.type === 'at' && e.attrs.id === targetOpenId)
  assert.ok(targetAt, 'target member_openid mention must be decoded into <at> element')
  assert.equal(targetAt.attrs.name, '群里张三')
  assert.equal(groupRes.event.user.name, '群管A')
  assert.equal(groupRes.event.member.nick, '大管家')
  assert.equal(groupRes.event.member.roles[0].id, 'admin')

  // 2. Race case where GROUP_MESSAGE_CREATE omits is_you: true -> still prepends @self AND preserves target mention
  const atNoIsYouPromise = adaptSession(bot, {
    op: 0,
    s: 12,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_RACE_AT_2',
    d: {
      id: 'MSG_RACE_2',
      content: ' 踢人  ',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  await new Promise((r) => setTimeout(r, 10))
  const grpNoIsYou = await adaptSession(bot, {
    op: 0,
    s: 13,
    t: 'GROUP_MESSAGE_CREATE',
    id: 'EVT_RACE_GRP_2',
    d: {
      id: 'MSG_RACE_2',
      content: `踢人 <@${targetOpenId}>`,
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId, member_role: 'owner' },
      mentions: [
        { member_openid: targetOpenId, username: '捣乱者' },
      ],
    },
  })
  assert.equal(await atNoIsYouPromise, undefined)
  assert.equal(grpNoIsYou.elements[0].type, 'at')
  assert.equal(grpNoIsYou.elements[0].attrs.id, '102075355')
  assert.equal(grpNoIsYou.elements.some((e) => e.type === 'at' && e.attrs.id === targetOpenId), true)

  // 3. Reversed order: GROUP_MESSAGE_CREATE (no is_you) arrives FIRST, then stripped GROUP_AT_MESSAGE_CREATE arrives -> merges cached rich payload!
  const grpFirst = await adaptSession(bot, {
    op: 0,
    s: 14,
    t: 'GROUP_MESSAGE_CREATE',
    id: 'EVT_REV_RICH_1',
    d: {
      id: 'MSG_REV_RICH',
      content: ` 禁言 <@${targetOpenId}> 5m`,
      message_type: QQ.Message.Type.QUOTE,
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId, username: '群管A', member_role: 'admin' },
      mentions: [{ member_openid: targetOpenId, username: '张三' }],
      msg_elements: [{ msg_idx: 'ORIG_9', content: '违规发言', author: { member_openid: targetOpenId, username: '张三' } }],
    },
  })
  assert.ok(grpFirst)
  const atAfterRichGrp = await adaptSession(bot, {
    op: 0,
    s: 15,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_REV_RICH_2',
    d: {
      id: 'MSG_REV_RICH',
      content: ' 禁言  5m',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_RACE',
      group_openid: 'GRP_RACE',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  assert.ok(atAfterRichGrp)
  assert.equal(atAfterRichGrp.elements[0].type, 'at')
  assert.equal(atAfterRichGrp.elements[0].attrs.id, '102075355')
  assert.equal(atAfterRichGrp.elements.some((e) => e.type === 'at' && e.attrs.id === targetOpenId), true)
  assert.equal(atAfterRichGrp.event.member.roles[0].id, 'admin')
  assert.equal(atAfterRichGrp.event.message.quote.user.id, targetOpenId)

  // 4. Standalone GROUP_AT_MESSAGE_CREATE (group without full message mode) completes cleanly after merge window
  const standaloneAt = await adaptSession(bot, {
    op: 0,
    s: 16,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_ALONE_AT',
    d: {
      id: 'MSG_ALONE_1',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_NO_FULL',
      group_openid: 'GRP_NO_FULL',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  assert.ok(standaloneAt)
  assert.equal(standaloneAt.elements[0].attrs.id, '102075355')

  // 5. Stopping bot while a merge timer is pending resolves cleanly without dangling timers
  const stopPendingPromise = adaptSession(bot, {
    op: 0,
    s: 17,
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'EVT_STOP_AT',
    d: {
      id: 'MSG_STOP_1',
      content: ' 余额',
      timestamp: new Date().toISOString(),
      group_id: 'GRP_STOP',
      group_openid: 'GRP_STOP',
      author: { id: adminOpenId, member_openid: adminOpenId },
    },
  })
  await bot.stop()
  assert.equal(await stopPendingPromise, undefined)
  assert.equal(bot.pendingGroupAtMessages.size, 0)
})
