/** Dữ liệu tham chiếu cùng nguồn với cửa sổ đã xác minh, không thử lại bằng pack nhúng. */
export async function readReference(file: string): Promise<string> {
  const response = await fetch('/api/v1/reference/' + encodeURIComponent(file), {
    mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error('VPS reference unavailable: ' + file + ' (HTTP ' + response.status + ')')
  return response.text()
}
