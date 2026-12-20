let dictionary = new Map<string,string>()
let loading: Promise<void> | undefined
export function loadDictionary():Promise<void> {
  return loading ??= import('./vi.json').then(m => {
    dictionary = new Map(Object.entries(m.default))
    if (enabled) window.dispatchEvent(new Event('mr:locale-ready'))
  }).catch(error => {
    loading = undefined
    throw error
  })
}
export function localeVersion() { return enabled ? dictionary.size : -1 }
const dynamic: [RegExp, string][] = [
    [/^Chart settings for (.+)$/, 'Cài đặt biểu đồ $1'],
    [/^Open (.+) chart in new window$/, 'Mở biểu đồ $1 trong cửa sổ mới'],
    [/^Hide (.+)$/, 'Ẩn $1'], [/^Show (.+)$/, 'Hiện $1'],
    [/^Follow latest bar: Turn (ON|OFF)$/, 'Bám theo nến mới nhất: $1'],
    [/^Blind Replay mode: Turn (ON|OFF)$/, 'Phát lại ẩn ngày: $1'],
    [/^Auto-pause before Red News: Turn (ON|OFF)$/, 'Tự dừng trước tin quan trọng: $1'],
    [/^(\d+) observations · Max ideal (.+)$/, '$1 quan sát · Lý tưởng cao nhất $2'],
    [/^(\d+) observations · Max (.+)$/, '$1 quan sát · Cao nhất $2'],
    [/^(\d+) trades · (\d+|—) days · (\d+|—) blocks · (.+)$/, '$1 giao dịch · $2 ngày · $3 khối · $4'],
    [/^Two-sided t = (.+) · assumes independent trades$/, 't hai phía = $1 · giả định các giao dịch độc lập'],
    [/^Screen: ≥ (.+) of positive IS$/, 'Ngưỡng: ≥ $1 của kỳ vọng dương trong mẫu'],
    [/^Knife-edge · (.+) spread$/, 'Nhạy với tham số · chênh lệch $1'],
    [/^Plateau · (.+) spread$/, 'Vùng ổn định · chênh lệch $1'],
    [/^Expectancy fell from (.+) in sample to (.+) in the holdout\.$/, 'Kỳ vọng giảm từ $1 trong mẫu xuống $2 trên mẫu giữ lại.'],
    [/^The screen requires at least (\d+) separate day blocks\. More exits on one day do not add blocks\.$/, 'Cần ít nhất $1 khối ngày riêng biệt. Thêm giao dịch đóng cùng ngày không làm tăng số khối.'],
    [/^The holdout needs at least (\d+) trades across (\d+) blocks\.$/, 'Mẫu giữ lại cần ít nhất $1 giao dịch trải trên $2 khối.'],
    [/^The holdout must retain at least (.+) of a positive in-sample mean\.$/, 'Mẫu giữ lại phải duy trì ít nhất $1 của kỳ vọng dương trong mẫu.'],
    [/^The largest (\d+) wins account for at least half of gross winning R\.$/, '$1 lệnh thắng lớn nhất chiếm ít nhất một nửa tổng R thắng.'],
    [/^Error: (.+)$/, 'Lỗi: $1'],
    [/^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/, '$1 năm $2'],
    [/^(.+) thresholds passed · confirm on independent data$/, '$1 đạt ngưỡng · cần xác nhận trên dữ liệu độc lập'],
    [/^(.+) saved on this device\.$/, '$1: đã lưu trên thiết bị này.'],
    [/^Start (.+)$/, 'Ban đầu $1'], [/^(.+)% return$/, 'Tỷ suất $1%'],
    [/^(\d+) long · (\d+) short$/, '$1 mua · $2 bán'],
    [/^Highest net P&L at (.+)$/, 'Lãi/lỗ ròng cao nhất lúc $1'],
    [/^Lowest net P&L at (.+)$/, 'Lãi/lỗ ròng thấp nhất lúc $1'],
    [/^Net (.+) during this entry window\.$/, 'Lãi/lỗ ròng $1 trong khung giờ vào lệnh này.'],
    [/^(Longs|Shorts) outperform by (.+) pp in win rate$/, '$1 có tỷ lệ thắng cao hơn $2 điểm phần trăm'],
    [/^(Longs|Shorts) hit (.+)% win rate vs (.+)% on the opposite side\.$/, '$1 thắng $2% so với $3% ở chiều ngược lại.'],
    [/^Strongest weekday: (.+)$/, 'Ngày hiệu quả nhất: $1'],
    [/^Contributed (.+) net P&L\.$/, 'Đóng góp $1 vào lãi/lỗ ròng.'],
    [/^Theme (.+)$/, 'Giao diện $1'], [/^Layout (.+)$/, 'Bố cục $1'],
    [/^Set timeframe (.+)$/, 'Chuyển khung $1'], [/^Switch symbol to (.+)$/, 'Đổi mã thành $1'],
  ]
let enabled = false
export function setLanguage(language: 'vi' | 'en') {
  enabled = language === 'vi'
  if (enabled) void loadDictionary().catch(error => console.error('Vietnamese labels unavailable',error))
  document.documentElement.lang = language
}

// The compiler calls this only at presentation sites. Never convert model keys,
// numbers, notes, or whole user interpolations into translated values.
export function uiText<T>(value: T): T | string {
  if (!enabled || typeof value !== 'string' || value.length < 2) return value
  const direct = dictionary.get(value)
  if (direct) return direct
  const trimmed = value.trim()
  if (!/[a-zA-Z]/.test(trimmed)) return value
  const translation = dictionary.get(trimmed) ?? dictionary.get(trimmed.replace(/^[a-z]/, c=>c.toUpperCase()))
  if (translation) return value.replace(trimmed, () => translation)
  for (const [pattern, replacement] of dynamic) {
    const match = pattern.exec(trimmed)
    if (!match) continue
    const group = match[1]
    const localized = trimmed.replace(pattern,replacement)
    return group && dictionary.has(group) ? localized.replace(group,()=>dictionary.get(group)!) : localized
  }
  const parts = /^([\d,.]+\s+)(.+)$/.exec(trimmed)
  if (parts) return parts[1] + (dictionary.get(parts[2]) ?? parts[2])
  return value
}
