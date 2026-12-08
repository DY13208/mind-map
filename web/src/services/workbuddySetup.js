export function workbuddySetupPrompt(serviceUrl) {
  const service = new URL(serviceUrl)
  if (!['https:', 'http:'].includes(service.protocol)) throw new Error('MCP 服务地址无效')
  const origin = service.origin
  return [
    '请在本机 WorkBuddy 自动配置 WCPD MCP，并实际验证连接。',
    `POST ${origin}/api/mcp-config/device 创建授权请求。展示 verification_uri 和 user_code，让我登录并确认；不要替我确认，不要展示 device_code。`,
    '按返回 interval（至少3秒）POST poll_uri，JSON为 {"device_code":"领取凭证"}。202继续等，429放慢，400停止；超过 expires_in 停止。',
    '200返回 mcpServers 后，确认 WorkBuddy 实际使用的配置路径，读取并备份原文件，合并所有返回服务，保留其他配置。已有 mind-map/mind-map-wiki 改名为 wcpd/wcpd-wiki；已有同名项更新，不重复添加。',
    '密钥只写本机配置，不显示到聊天、日志、命令行或Git。检查JSON，重新加载MCP，使用只读调用验证。首次信任或启用由我按客户端提示确认；不要修改脑图或知识库业务数据。验证失败时给出原因，不要宣称已连接。'
  ].join('\n')
}

export function workbuddySetupLink(serviceUrl) {
  const url = new URL('workbuddy://task')
  url.searchParams.set('action', 'start')
  url.searchParams.set('prompt', workbuddySetupPrompt(serviceUrl))
  return url.href
}
