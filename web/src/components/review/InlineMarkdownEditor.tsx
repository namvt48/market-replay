import { useLayoutEffect, useRef, useState, type ClipboardEvent, type MouseEvent, type ReactElement } from 'react'
import { clipboardImageFiles, imageFileDataUrl } from '../../lib/clipboard-images'

const imageToken = /!\[([^\]]*)\]\((data:image\/(?:png|jpeg|gif|webp);base64,[^)]+|\/api\/v1\/images\/[\w-]+)\)/g

interface Props {
  value: string
  onChange: (value: string) => void
  onImageOpen: (image: { src: string; alt: string }) => void
}

function inlineImage(src: string, alt: string): HTMLImageElement {
  const image = document.createElement('img')
  image.src = src
  image.alt = alt || 'Pasted image'
  image.dataset.inlineMarkdownImage = 'true'
  image.contentEditable = 'false'
  image.draggable = false
  image.className = 'inline-block max-h-64 max-w-full cursor-zoom-in rounded-control border border-line align-middle'
  return image
}

function writeMarkdown(root: HTMLDivElement, markdown: string): void {
  const fragment = document.createDocumentFragment()
  let cursor = 0
  for (const match of markdown.matchAll(imageToken)) {
    const index = match.index ?? 0
    if (index > cursor) fragment.append(document.createTextNode(markdown.slice(cursor, index)))
    fragment.append(inlineImage(match[2], match[1]))
    cursor = index + match[0].length
  }
  if (cursor < markdown.length) fragment.append(document.createTextNode(markdown.slice(cursor)))
  root.replaceChildren(fragment)
}

function readMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (!(node instanceof HTMLElement)) return ''
  if (node instanceof HTMLImageElement && node.dataset.inlineMarkdownImage === 'true') return `![${node.alt}](${node.getAttribute('src')})`
  if (node.dataset.imagePasteMarker === 'true') return ''
  if (node.tagName === 'BR') return '\n'
  const inner = [...node.childNodes].map(readMarkdown).join('')
  return node.tagName === 'DIV' || node.tagName === 'P' ? `${inner}\n` : inner
}

function placeCursorAfter(node: Node): void {
  const range = document.createRange()
  range.setStartAfter(node)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

export function InlineMarkdownEditor({ value, onChange, onImageOpen }: Props): ReactElement {
  const editorRef = useRef<HTMLDivElement>(null)
  const lastValue = useRef('')
  const [pasteError, setPasteError] = useState('')

  useLayoutEffect(() => {
    const editor = editorRef.current
    if (!editor || lastValue.current === value) return
    // A receipt changes only image URLs. Preserve the live selection and
    // any other paste still reading its file instead of rebuilding the DOM.
    const before = lastValue.current
    const images = editor.querySelectorAll<HTMLImageElement>('img[data-inline-markdown-image]')
    const tokens = images.length ? [...value.matchAll(imageToken)] : []
    if (images.length && images.length === tokens.length && before.replace(imageToken, '![$1]()') === value.replace(imageToken, '![$1]()')) {
      images.forEach((image, index) => {
        if (image.getAttribute('src') !== tokens[index][2]) image.src = tokens[index][2]
      })
    } else writeMarkdown(editor, value)
    lastValue.current = value
  }, [value])

  const sync = (): void => {
    const editor = editorRef.current
    if (!editor) return
    const next = [...editor.childNodes].map(readMarkdown).join('').replace(/\n$/, '')
    lastValue.current = next
    onChange(next)
  }

  const paste = (event: ClipboardEvent<HTMLDivElement>): void => {
    const files = clipboardImageFiles(event.clipboardData)
    if (files.length === 0) return
    event.preventDefault()
    setPasteError('')
    if (files.some((file) => !/^image\/(?:jpeg|png|webp|gif)$/.test(file.type) || file.size > 10 * 1024 * 1024)) {
      setPasteError('Paste a PNG, JPEG, WebP or GIF up to 10 MiB.')
      return
    }
    const editor = editorRef.current
    if (!editor) return
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    const marker = document.createElement('span')
    marker.dataset.imagePasteMarker = 'true'
    marker.textContent = '\u200b'
    if (range && editor.contains(range.commonAncestorContainer)) {
      range.deleteContents()
      range.insertNode(marker)
    } else editor.append(marker)
    placeCursorAfter(marker)
    void Promise.all(files.map(imageFileDataUrl)).then((sources) => {
      if (!marker.isConnected) return
      const images = sources.map((source, index) => inlineImage(source, `Pasted image ${index + 1}`))
      marker.replaceWith(...images)
      const last = images.at(-1)
      if (last) placeCursorAfter(last)
      sync()
    }, () => {
      if (!marker.isConnected) return
      marker.remove()
      setPasteError('Could not read the image. Paste it again.')
    })
  }

  const doubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof HTMLImageElement) || target.dataset.inlineMarkdownImage !== 'true') return
    event.preventDefault()
    onImageOpen({ src: target.src, alt: target.alt })
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {pasteError && <p role="alert" className="text-ui-meta text-loss-bright">{pasteError}</p>}
      {!value ? <span className="pointer-events-none absolute left-0 top-0 text-ui-journal text-muted">What was your setup? How did you manage the trade?</span> : null}
      <div ref={editorRef} role="textbox" aria-label="Trade review Markdown" aria-multiline="true" contentEditable suppressContentEditableWarning tabIndex={0} onInput={sync} onBlur={sync} onPaste={paste} onDoubleClick={doubleClick} className="relative min-h-0 flex-1 overflow-y-auto rounded-control whitespace-pre-wrap bg-transparent text-ui-journal text-ink [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-active-bright" />
    </div>
  )
}
