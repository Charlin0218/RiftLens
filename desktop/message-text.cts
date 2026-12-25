export function validReplyText(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 240 ||
    [...value].length > 120 ||
    !/^[\p{L}\p{N} ，。！？、…（）“”‘’,.!?'"()~～：:—-]+$/u.test(value)
  )
    return false
  const text = value.normalize('NFKC').trim()
  if (/^[!.-]|[a-z][a-z0-9+.-]*:|[\p{L}\p{N}][.。][a-z0-9]/iu.test(text))
    return false
  const compact = text.replace(/[ -]/g, '')
  return (
    !/(?:puuid|summonerid|accountid|fromid|conversationid|messageid|bearer|basic|authorization|cookie|token|password|passwd|secret|credential|session|privatekey|apikey|jwt|riotclient|lockfile|密码|口令|密钥|令牌|凭据|验证码|账号|帐号)/iu.test(
      compact,
    ) &&
    !/(?:\d{8,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}|[a-z0-9-]{24,}[0-9]|[0-9][a-z0-9-]{23,})/iu.test(
      text,
    )
  )
}
