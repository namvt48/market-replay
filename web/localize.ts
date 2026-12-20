import ts from 'typescript'
import type { Plugin } from 'vite'

// Translate only presentation sites. Leave data, enum values, commands, keys and
// user-generated content untouched, including option values inferred from text.
const labels = new Set(['aria-label', 'aria-description', 'aria-valuetext', 'placeholder', 'title', 'alt'])
const uiField = /^(?:label|caption|heading|detail|description|summaryLabel|message|hint|feedback|error|reason|notice|warning|action|unit|mode|page|category|phase|status|scope|tab|shortcut|tool|section|fieldLabel|axisLabel|empty|header|subtitle|title|tooltip|text|preset|side|kind|support)$/
function native(node: ts.Node): boolean {
  return ts.isJsxElement(node) && /^[a-z]/.test(node.openingElement.tagName.getText())
}
function visible(expr: ts.Expression, file: string): boolean {
  if (ts.isStringLiteralLike(expr) || ts.isTemplateExpression(expr)) return true
  const name = expr.getText()
  if (ts.isElementAccessExpression(expr) && ts.isArrayLiteralExpression(expr.expression)
      && expr.expression.elements.every(ts.isStringLiteralLike)) return true
  if (name === 'title' && file.endsWith('/review/ReviewPanel.tsx')) return false
  if (name === 'view' && file.endsWith('/station/StationMenu.tsx')) return true
  if (name === 'name' && /\/(ReviewHistory|ResearchTables|DashboardDistributions|DockLayout)\.tsx$/.test(file)) return true
  if (/^(monthTitle|calendarWeekday)\.format\(/.test(name)) return true
  if (/^screen\(/.test(name) && file.endsWith('/StrategyLab.tsx')) return true
  if (file.includes('/analytics/') && /^(?:children|info|help|note|command|datum\.title|day\.day|check\.(?:label|value)|profile\.(?:title|detail)|verdict\.(?:title|description)|item\.(?:eyebrow|accessible)|source\.status|timing\[.+\]|metrics\[.+\]|o\.cohort\.phase|o\.report\?\.type)$/.test(name)) return true
  if (file.endsWith('/analytics/DashboardBuilder.tsx') && (name === 'name' || name === 'n')) return name === 'n'
  if (/^(props\.tool|[tps]\.(side|kind|disposition)|trade\.side|monthName|exit\[|monthNames\[|weekDays\[)/.test(name)) return true
  if (name === 'name' && file.endsWith('/eval/EvalSetupScreen.tsx')) return true
  if (/^(day|weekday)$/.test(name) && /Calendar|DashboardDistributions/.test(file)) return true
  if (ts.isJsxExpression(expr.parent) && ts.isJsxElement(expr.parent.parent) && expr.parent.parent.openingElement.tagName.getText() === 'th') return true
  if (uiField.test(name) || /^(?:plots|orderTypes|orderSides|roles|labels|categories|titles)\[/.test(name)) return true
  if (/^(?:shortcuts?|item|option|group|column|metric|field|stat|config|section|entry|choice|cmd|action|result|row|props)\.(?:label|description|action|unit|warning|heading|hint|category|caption|status|title|message|noteText|help|detail|reason|error|side)$/.test(name)) return true
  if (/\/settings\/|WorkbenchPanel|ThemeStudio|IntervalPanel|TimeframeMenu/.test(file) && name === 'name' && !file.includes('TagsSettings')) return true
  if (file.endsWith('StrategyLab.tsx') && name === 'p') return true
  if (/^(?:featureLabel|sessionStatus|statusLabel|formatDuration|reasonLabel|roleLabel)\(/.test(name)) return true
  return false
}

export function localize(): Plugin {
  return { name: 'replay:ui-language', enforce: 'pre', transform(code, id) {
    const file = id.split('?')[0]
    if (!file.includes('/src/') || !file.endsWith('.tsx') || /\/locale\/|\.(test|spec)\.tsx$/.test(file)) return
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const edits: { a: number; b: number; value: string }[] = []
    function put(n: ts.Node, value: string) { edits.push({ a: n.getStart(source), b: n.end, value }) }
    function wrap(e: ts.Expression) {
      if (ts.isConditionalExpression(e)) { wrap(e.whenTrue); wrap(e.whenFalse); return }
      if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
        visit(e.left); wrap(e.right); return
      }
      if (ts.isParenthesizedExpression(e)) { wrap(e.expression); return }
      if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { wrap(e.left); wrap(e.right); return }
      if (!visible(e, file)) { visit(e); return }
      if (ts.isTemplateExpression(e)) {
        const chunks = ['__mrText('+JSON.stringify(e.head.text)+')']
        for (const s of e.templateSpans) chunks.push('String('+(visible(s.expression,file)?'__mrText('+s.expression.getText()+')':s.expression.getText())+')','__mrText('+JSON.stringify(s.literal.text)+')')
        put(e, chunks.join('+'));return
      }
      put(e, '__mrText(' + e.getText() + ')')
    }
    function visit(n: ts.Node) {
      if (ts.isJsxText(n)) {
        const text = n.text.replace(/\s*\n\s*/g,' ').trim()
        if (!/[a-z]{2}/i.test(text)) return
        const start = n.getFullStart() + n.text.search(/\S/)
        edits.push({a:start,b:n.end-(n.text.length-n.text.trimEnd().length),value:'{__mrText('+JSON.stringify(decode(text))+')}'});return
      }
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText()==='option' && !n.openingElement.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.getText()==='value')) {
        if (n.children.length !== 1) return
        const child=n.children[0]
        const raw = ts.isJsxText(child) ? JSON.stringify(decode(child.text.trim())) : ts.isJsxExpression(child) && child.expression && ts.isIdentifier(child.expression) ? child.expression.text : null
        if (!raw) return
        const at=n.openingElement.tagName.end
        edits.push({a:at,b:at,value:' value={'+raw+'}'})
      }
      if (ts.isJsxAttribute(n)) {
        const attr=n.name.getText(), init=n.initializer
        const tag = n.parent.parent.tagName.getText()
        if (!init || !(labels.has(attr) || (tag === 'optgroup' && attr === 'label')) || /^[A-Z]/.test(tag)) { if(init)visit(init);return }
        if (ts.isStringLiteral(init)) put(init,'{__mrText('+JSON.stringify(decode(init.text))+')}')
        else if (ts.isJsxExpression(init) && init.expression) wrap(init.expression)
        return
      }
      if (ts.isJsxExpression(n) && n.expression && (native(n.parent)||ts.isJsxFragment(n.parent)||
        (ts.isJsxElement(n.parent) && /^(EvidenceHeader|EvidenceButton|AnalyticsInfoTip|DecisionInfoTip)$/.test(n.parent.openingElement.tagName.getText())))) {
        wrap(n.expression);return
      }
      if (ts.isCallExpression(n) && n.expression.getText()==='window.confirm' && n.arguments[0]) { wrap(n.arguments[0]);return }
      ts.forEachChild(n, visit)
    }
    visit(source)
    if (!edits.length) return
    const parts = ["import { uiText as __mrText } from '/src/locale/text'\n"]
    let at=0
    for (const {a,b,value} of edits) { parts.push(code.slice(at,a),value); at=b }
    parts.push(code.slice(at))
    return {code:parts.join(''),map:null}
  }}
}

function decode(s:string) {
  return s.replaceAll('&amp;','&').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&nbsp;','\u00a0')
}
