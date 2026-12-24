/**
 * 钉钉智答 2.0 —— 宿主侧入口。
 *
 * 职责：
 *  - 注册 ROUTE_PREFIX 路由前缀（state / events(SSE) / action）；
 *  - 启动 DingtalkAgentService：按组织 profile 挂载 dws 事件监听，
 *    实时接收私信与群 @ 消息，由绑定工作区的只读 agent 起草回复，
 *    按自动发送白名单与置信度阈值决定直接发出还是等人工确认。
 */

export const name = 'dingtalk-zhida2'

export const inject = ['webServer']

export { Config } from './src/host/config.js'

import { DingtalkAgentService, ROUTE_PREFIX } from './src/host/service.js'

export function apply(ctx, config) {
  const service = new DingtalkAgentService(ctx, config)

  ctx.effect(
    () => service.start(),
    'dingtalk-zhida2: service lifecycle',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        auth: 'required',
        handler: (req, res, peer) => service.handleHttp(ctx, req, res, peer),
      }),
    'dingtalk-zhida2: http routes',
  )
}
