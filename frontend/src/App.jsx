import { ACCEPT_ATTR, guardSingleFile, guardFileList } from './utils/filePolicy.js'
import { useState, useEffect, useRef } from 'react'
import IndexSidebar from './components/IndexSidebar.jsx'
import IndexResultCard from './components/IndexResultCard.jsx'
import DocumentViewer from './components/DocumentViewer.jsx'
import { tagContent, toViewerDoc } from './services/api.js'

const SESSIONS_KEY = 'index_sessions'

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

function shorten(text, max) {
  return text.length > max ? text.slice(0, max) + '\u2026' : text
}

const GENERIC_CHAT_INPUTS = new Set([
  'hi', 'hello', 'hey', 'hola', 'hii', 'hiii', 'heyy', 'yo', 'sup',
  'how are you', 'how are u', 'how r u', 'how r you', 'how are you doing',
  'how are u doing', 'hows it going', 'how is it going', 'whats up',
  'good morning', 'good afternoon', 'good evening', 'greetings',
  'hi there', 'hello there', 'hey there', 'ok', 'okay', 'thanks', 'thank you'
])

function isGenericGreeting(text) {
  if (!text) return true
  const cleaned = text.trim().toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ')
  if (cleaned.length <= 2) return true
  if (GENERIC_CHAT_INPUTS.has(cleaned)) return true
  return /^(?:hi+|h[ea]y+|h[ea]llo+|hlo|hola|greetings?|yo+|sup|namaste)(?:\s+(?:there|index|agent|bot|all|team|friend|buddy))?$/.test(cleaned) ||
         /^(?:(?:hi+|h[ea]y+|h[ea]llo+|hlo)\s+)?(?:how|hw)\s+(?:r|are|re)\s+(?:u|you|yu)(?:\s+doing)?$/.test(cleaned) ||
         /^(?:hru|whats?\s+up|hows?\s+it\s+going|hows?\s+u)$/.test(cleaned)
}


function _stripGreetingPrefix(raw, aiResponse) {
  const _isBlocked = Boolean(
    aiResponse && (
      aiResponse.rejected ||
      aiResponse.rejection_details ||
      aiResponse.guardrail_status === 'BLOCKED' ||
      aiResponse.guardrail_details?.blocked ||
      aiResponse.guardrails?.status === 'BLOCKED' ||
      aiResponse.guardrail_details?.guardrails?.status === 'BLOCKED'
    )
  )
  if (_isBlocked) {
    const g = aiResponse.guardrails || aiResponse.guardrail_details?.guardrails || {}
    const actionTitle = g.action === 'BLOCKED_PROMPT_INJECTION'
      ? 'Prompt Injection'
      : g.action === 'BLOCKED_SENSITIVE_CREDENTIALS'
        ? 'Sensitive Credentials'
        : g.action === 'BLOCKED_UNWANTED_CONTENT'
          ? 'Unsafe Request'
          : ''
    const rawAction = String(
      aiResponse.rejection_details?.title ||
      actionTitle ||
      g.triggered_rule ||
      aiResponse.guardrail_details?.reason ||
      g.action ||
      'Security Policy'
    )
      .replace(/^BLOCKED_/i, '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[_-]+/g, ' ')
      .replace(/^(?:Security(?:\s*&\s*Credential)?|AI Safety)\s+Guardrail\s+Block:\s*/i, '')
      .replace(/[()\[\]:;,.!?/]+/g, ' ')
      .trim()
    const dangling = new Set(['a', 'an', 'the', 'of', 'for', 'with', 'and', 'or', 'in', 'on', 'to', 'by', 'at', 'from', 'as', 'is'])
    const words = rawAction.split(/\s+/).filter(Boolean).slice(0, 3)
    while (words.length > 1 && dangling.has(words[words.length - 1].toLowerCase())) words.pop()
    const cleanT = words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') || 'Request'
    const out = /blocked/i.test(cleanT) ? cleanT : `${cleanT} Blocked`
    return out.split(/\s+/).slice(0, 4).join(' ')
  }
  const full = String(raw || '')
    .replace(/\s*[—–]+\s*$/g, '')
    .replace(/\s+(?:for|to|from)\s+(?:valued\s+customer|customer|client|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*$/i, '')
    .trim()
  if (!full) return ''
  if (full.length > 60000) return 'Payload Too Large'
  if (/(.)\1{9,}/.test(full) || (full.length > 45 && !/\s/.test(full))) return 'Invalid Input'

  const subjMatch = full.match(/(?:^|\n)\s*(?:subject|title|topic|re)\s*:\s*([^\n]{4,60})/i)
  if (subjMatch && subjMatch[1] && !/^(?:dear|hello|hi|hey)\b/i.test(subjMatch[1].trim())) {
    return subjMatch[1]
      .trim()
      .replace(/\s+(?:for|to|from)\s+(?:valued\s+customer|customer|client|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*$/i, '')
      .replace(/[,:;.!?-]+$/, '')
      .split(/\s+/)
      .slice(0, 4)
      .join(' ')
  }

  let cleaned = full.replace(/\s+/g, ' ')
  for (let i = 0; i < 4; i++) {
    const prev = cleaned
    cleaned = cleaned
      .replace(/^(?:dear|hello|hi|hey|good\s+(?:morning|afternoon|evening)|greetings|to\s+whom\s+it\s+may\s+concern)\b[^\n,.!?]*[,:.!?\n]*\s*/i, '')
      .replace(/^(?:(?:we|i)\s+hope\b[^.!?\n]*[.!?\n]*\s*)/i, '')
      .replace(/^(?:i\s+am\s+writing\s+to\s+[^.!?\n]*|please\s+find\s+(?:attached|below)\s+|thank\s+you\s+for\s+[^.!?\n]*[.!?\n]*\s*)/i, '')
      .replace(/^(?:can\s+you|please|kindly|could\s+you|would\s+you|i\s+want\s+to|i\s+need\s+to|help\s+me|make\s+this|make|rewrite|turn)\s+/i, '')
      .replace(/^(?:this|the|my|our|it|in|a|an)\s+/i, '')
      .trim()
    if (cleaned === prev) break
  }

  if (/^(?:dear|hello|hi|hey)\b/i.test(cleaned) || /hope\s+you(?:'re|\s+are)\s+doing\s+well/i.test(cleaned)) return ''

  const stop = new Set(['a', 'an', 'the', 'this', 'that', 'for', 'of', 'with', 'and', 'or', 'in', 'on', 'to', 'as', 'is', 'it', 'by', 'at', 'from'])
  const noParens = cleaned.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ')
  const rawWords = noParens.replace(/[,:;.!?()\[\]]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  const meaningful = rawWords.filter(w => !stop.has(w.toLowerCase()))
  const pick = (meaningful.length >= 2 ? meaningful : rawWords).slice(0, 4)
  while (pick.length > 1 && stop.has(pick[pick.length - 1].toLowerCase())) pick.pop()
  return pick.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

function _extractAiSemanticTitle(aiResponse) {
  if (!aiResponse || typeof aiResponse !== 'object') return ''
  if (
    aiResponse.rejected ||
    aiResponse.rejection_details ||
    aiResponse.guardrail_status === 'BLOCKED' ||
    aiResponse.guardrail_details?.blocked ||
    aiResponse.guardrails?.status === 'BLOCKED' ||
    aiResponse.guardrail_details?.guardrails?.status === 'BLOCKED'
  ) {
    return _stripGreetingPrefix('', aiResponse)
  }
  const titleFields = [
    aiResponse.redesigned_document?.title,
    aiResponse.basic?.title,
    aiResponse.omnichannel_payload?.campaign_name,
    Array.isArray(aiResponse.channels?.email?.subject_lines) ? aiResponse.channels.email.subject_lines[0] : aiResponse.channels?.email?.subject_lines,
    aiResponse.comparison_title,
    aiResponse.review_title,
    aiResponse.statement_title,
    aiResponse.migration_title,
    aiResponse.model_title,
    aiResponse.document_title,
    aiResponse.metadata?.title,
    aiResponse.dublin_core?.title,
    aiResponse.primary_category,
    aiResponse.primary_topic,
    Array.isArray(aiResponse.taxonomy) ? aiResponse.taxonomy[0]?.name : '',
    aiResponse.title,
  ]
  const prosePattern = /^(?:(?:the|this)\s+(?:document|file|text|notice|statement|message|content|draft|report)\s+(?:contains|has|shows|includes|lacks|is|presents|exhibits|reveals|requires)|there\s+are|several|multiple|overall|the\s+provided)/i
  for (const raw of titleFields) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const firstClause = raw.split(/[.!?\n—–]/)[0].trim()
    if (prosePattern.test(firstClause) || firstClause.split(/\s+/).length > 9) continue
    const clean = _stripGreetingPrefix(firstClause)
    if (clean && !prosePattern.test(clean) && clean.split(/\s+/).length >= 2) {
      return clean.split(/\s+/).slice(0, 4).join(' ')
    }
  }
  return ''
}


function formatSmartTitle(text, fileName) {
  text = _stripGreetingPrefix(text)

  // If user supplied text prompt, strip filler prefixes
  if (text && !isGenericGreeting(text)) {
    let clean = text.trim().replace(/\s+/g, ' ')
    clean = clean.replace(/^(?:can you|please|kindly|could you|would you|i want to|i need to|help me|can u|plz)\s+/i, '')
    clean = clean.replace(/^(?:extract|index|tag|metadata|classify|catalog|analyze|summarize|review)\s+(?:this|the|my|our)?\s*/i, '')
    clean = clean.replace(/^(?:document|metadata|file|data|record|content|text)\s+(?:for|on|about|regarding)?\s*/i, '')
    clean = clean.replace(/^[?:!.,-\s]+/, '')
    if (clean.length > 2) {
      const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1)
      return shorten(capitalized, 42)
    }
  }

  return 'New conversation'
}

function loadSessions() {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY)
    const list = raw ? JSON.parse(raw) : []
    return list
      .filter(s => (s.messages || []).length > 0)
      .map(s => {
        let title = s.title || 'New conversation'
        // Filter out any corrupt HTML responses from earlier CloudFront 403 errors
        const messages = (s.messages || []).filter(m => {
          const str = typeof m.data === 'string' ? m.data : (typeof m.content === 'string' ? m.content : '')
          return !str.includes('<!doctype') && !str.includes('<html')
        })

        // Upgrade unlocked sessions: prefer AI metadata title, or smart-stripped prompt/filename
        const _hasValidSavedTitle = s.title && !/^(?:new conversation|taxonomy consultation|untitled|dear\b|hello\b|hi\b|hey\b)/i.test(String(s.title).trim())
        if (!s.titleLocked && !_hasValidSavedTitle) {
          const lastIndexMsg = [...messages].reverse().find(m => m.role === 'ai' && m.data?.basic?.title)
          const bt = lastIndexMsg ? shorten(lastIndexMsg.data.basic.title, 48) : null
          if (bt) {
            title = bt
          } else {
            const topicMsg = messages.find(m => m.role === 'user' && ((m.text && !isGenericGreeting(m.text)) || m.fileName))
            if (topicMsg) {
              title = formatSmartTitle(topicMsg.text, topicMsg.fileName)
            } else if (isGenericGreeting(title)) {
              title = 'New conversation'
            }
          }
        }

        return { ...s, title, messages }
      })
      .filter(s => (s.messages || []).length > 0)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  } catch {
    return []
  }
}

function stripHeavyBlobs(sessions, dropAllPreviews = false) {
  return (sessions || [])
    .filter(s => (s.messages || []).length > 0)
    .map(s => ({
      ...s,
      messages: (s.messages || []).map(m => {
        const cleanDocMeta = m.documentMetadata
          ? {
              ...m.documentMetadata,
              preview: dropAllPreviews
                ? ''
                : typeof m.documentMetadata.preview === 'string' && m.documentMetadata.preview.length > 60000
                  ? m.documentMetadata.preview.slice(0, 60000)
                  : m.documentMetadata.preview
            }
          : m.documentMetadata
        const cleanFile = m.file
          ? {
              name: m.file.name,
              filename: m.file.filename || m.file.name,
              size: m.file.size,
              url: m.file.url,
              view_url: m.file.view_url
            }
          : m.file
        return {
          ...m,
          isNew: false,
          documentMetadata: cleanDocMeta,
          file: cleanFile
        }
      })
    }))
}

function saveSessions(sessions) {
  try {
    const valid = stripHeavyBlobs(sessions, false)
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(valid))
  } catch {
    try {
      const compact = stripHeavyBlobs(sessions, true).slice(0, 25)
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(compact))
    } catch {
      // ignore if storage is disabled
    }
  }
}

function formatTimestamp(ts) {
  if (!ts) return 'TODAY'
  const d = new Date(ts)
  if (isNaN(d.getTime())) return String(ts)
  const now = new Date()
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 0) {
    return `TODAY · ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  } else if (diffDays === 1) {
    return 'YESTERDAY'
  } else {
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }).toUpperCase()
  }
}

function getPreview(messages) {
  if (!messages || messages.length === 0) return 'Previous metadata extraction.'
  const lastAi = [...messages].reverse().find(m => m.role === 'ai')
  if (lastAi?.data?.summary) {
    return lastAi.data.summary.slice(0, 85) + (lastAi.data.summary.length > 85 ? '...' : '')
  }
  if (lastAi?.data?.message) {
    return lastAi.data.message.slice(0, 85) + (lastAi.data.message.length > 85 ? '...' : '')
  }
  const fileMsg = messages.find(m => m.fileName || m.file?.name)
  if (fileMsg) {
    return `Attached document: ${fileMsg.fileName || fileMsg.file?.name}`
  }
  const firstUser = messages.find(m => m.role === 'user' && ((m.text && !isGenericGreeting(m.text)) || (m.content && typeof m.content === 'string' && !isGenericGreeting(m.content))))
  if (firstUser?.text) return firstUser.text.slice(0, 85)
  if (firstUser?.content && typeof firstUser.content === 'string') return firstUser.content.slice(0, 85)
  return 'Metadata intelligence & categorization preview.'
}

export default function App() {
  const [view, setView] = useState('home') // 'home' | 'chat'
  const [sessions, setSessions] = useState(loadSessions)
  const [currentSessionId, setCurrentSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [inputText, setInputText] = useState('')
  const [homeInputText, setHomeInputText] = useState('')
  const [attachedFile, setAttachedFile] = useState(null)

  useEffect(() => {
    const extractFiles = (dt) => {
      if (!dt) return []
      if (dt.files && dt.files.length > 0) return Array.from(dt.files)
      if (dt.items) {
        return Array.from(dt.items).filter(it => it.kind === 'file').map(it => it.getAsFile()).filter(Boolean)
      }
      return []
    }
    const onDragOver = (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault()
    }
    const onDrop = (e) => {
      const files = extractFiles(e.dataTransfer)
      if (files.length > 0) {
        e.preventDefault()
        const _ok = guardSingleFile(files[0]); if (_ok) setAttachedFile(_ok)
      }
    }
    const onPaste = (e) => {
      const files = extractFiles(e.clipboardData)
      if (files.length > 0) {
        e.preventDefault()
        const _ok = guardSingleFile(files[0]); if (_ok) setAttachedFile(_ok)
      }
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
    }
  }, [])
  const [isThinking, setIsThinking] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [viewerDoc, setViewerDoc] = useState(null)
  const [copiedMsgId, setCopiedMsgId] = useState(null)
  const [editingMsgId, setEditingMsgId] = useState(null)
  const [editingText, setEditingText] = useState('')
  const [editingSize, setEditingSize] = useState(null)

  function handleCopyUserText(msgId, text) {
    const clean = String(text || '').trim()
    if (!clean) return
    navigator.clipboard?.writeText(clean).catch(() => {})
    setCopiedMsgId(msgId)
    setTimeout(() => setCopiedMsgId(prev => (prev === msgId ? null : prev)), 1500)
  }

  function handleStartEditUserText(msgId, text, e) {
    const clean = String(text || '').trim()
    if (!clean) return
    const grp = e?.currentTarget?.closest('.userMsgGroup')
    const textEl = grp?.querySelector('.bubble.user > div:last-child')
    const tRect = textEl?.getBoundingClientRect()
    setEditingSize(tRect ? { innerWidth: tRect.width, height: tRect.height } : null)
    setEditingMsgId(msgId)
    setEditingText(clean)
  }

  function handleSaveEditUserText(msgIdx, newText) {
    const clean = String(newText || '').trim()
    if (!clean || isThinking) return
    const truncated = messages.slice(0, msgIdx)
    setEditingMsgId(null)
    setEditingText('')
    setEditingSize(null)
    setMessages(truncated)
    setSessions(prev => prev.map(s => {
      if (s.id !== currentSessionId) return s
      const nextTitle = (msgIdx === 0 && !s.titleLocked) ? formatSmartTitle(clean, null) : s.title
      return { ...s, title: nextTitle, messages: truncated }
    }))
    handleSend(clean, null, currentSessionId, truncated)
  }

  function openDocument(meta) {
    let target = meta || {}
    if (!target.view_url && !target.viewUrl && !target.url) {
      const aiWithDoc = messages.find(m => m.documentMetadata?.view_url || m.data?.document_metadata?.view_url)
      const found = aiWithDoc?.documentMetadata || aiWithDoc?.data?.document_metadata
      if (found) {
        target = { ...target, ...found }
      }
    }
    setViewerDoc(toViewerDoc(target))
  }
  useEffect(() => {
    setViewerDoc(null)
  }, [currentSessionId])

  const homeFileInputRef = useRef(null)
  const chatFileInputRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const sessionsRef = useRef(sessions)
  const prevLastRoleRef = useRef(null)
  const sessionJustChangedRef = useRef(false)

  useEffect(() => {
    sessionsRef.current = sessions
    saveSessions(sessions)
  }, [sessions])

  // Scroll behavior:
  // 1. Session change -> top: 0
  // 2. New AI reply -> smoothly scroll container to top of AI card
  // 3. User message / thinking -> bottom
  useEffect(() => {
    const el = messagesContainerRef.current
    if (!el) return

    if (sessionJustChangedRef.current) {
      sessionJustChangedRef.current = false
      const timer = setTimeout(() => {
        const aiBubbles = el.querySelectorAll('.bubble.ai')
        const lastAi = aiBubbles[aiBubbles.length - 1]
        if (lastAi) {
          const elRect = el.getBoundingClientRect()
          const bubbleRect = lastAi.getBoundingClientRect()
          const targetTop = el.scrollTop + (bubbleRect.top - elRect.top) - 18
          el.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
        } else {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        }
      }, 50)
      prevLastRoleRef.current = messages[messages.length - 1]?.role
      return () => clearTimeout(timer)
    }

    const lastMsg = messages[messages.length - 1]
    const currentLastRole = lastMsg?.role
    const isNewAiReply = currentLastRole === 'ai' && (prevLastRoleRef.current === 'thinking' || lastMsg?.isNew)

    if (isNewAiReply) {
      const timer = setTimeout(() => {
        if (!el) return
        const aiBubbles = el.querySelectorAll('.bubble.ai')
        const lastAiBubble = aiBubbles[aiBubbles.length - 1]
        if (lastAiBubble) {
          const elRect = el.getBoundingClientRect()
          const bubbleRect = lastAiBubble.getBoundingClientRect()
          const targetTop = el.scrollTop + (bubbleRect.top - elRect.top) - 18
          el.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
        }
      }, 50)
      prevLastRoleRef.current = currentLastRole
      return () => clearTimeout(timer)
    } else if (currentLastRole === 'user' || isThinking) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }

    prevLastRoleRef.current = currentLastRole
  }, [messages, isThinking])

  const currentSession = sessions.find(s => s.id === currentSessionId)

  const goHome = () => {
    setDrawerOpen(false)
    setViewerDoc(null)
    setCurrentSessionId(null)
    setMessages([])
    setAttachedFile(null)
    setView('home')
  }

  const openNewChat = (initialText = '', file = null) => {
    sessionJustChangedRef.current = true
    setDrawerOpen(false)
    setEditingTitle(false)
    if (initialText || file) {
      handleSend(initialText, file, null)
    } else {
      // Blank draft: NO empty session stored in history until user actually sends a message
      setCurrentSessionId(null)
      setMessages([])
      setView('chat')
    }
  }

  const selectSession = (sessionId) => {
    const s = sessions.find(item => item.id === sessionId)
    if (!s) return
    sessionJustChangedRef.current = true
    setCurrentSessionId(s.id)
    setMessages(s.messages || [])
    setView('chat')
    setDrawerOpen(false)
    setEditingTitle(false)
    setTimeout(() => {
      const el = messagesContainerRef.current
      if (el) {
        const aiBubbles = el.querySelectorAll('.bubble.ai')
        const lastAi = aiBubbles[aiBubbles.length - 1]
        if (lastAi) {
          const elRect = el.getBoundingClientRect()
          const bubbleRect = lastAi.getBoundingClientRect()
          const targetTop = el.scrollTop + (bubbleRect.top - elRect.top) - 18
          el.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
        } else {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        }
      }
    }, 60)
  }

  const renameSession = (id, newTitle) => {
    setSessions(prev => prev.map(s => s.id === id ? { ...s, title: newTitle, titleLocked: true } : s))
  }

  const deleteSession = (id) => {
    const idx = sessionsRef.current.findIndex(s => s.id === id)
    const next = sessionsRef.current.filter(s => s.id !== id)
    sessionsRef.current = next
    saveSessions(next)
    setSessions(next)

    if (id === currentSessionId) {
      if (next.length > 0) {
        const nextSess = next[idx >= 0 && idx < next.length ? idx : next.length - 1]
        sessionJustChangedRef.current = true
        setCurrentSessionId(nextSess.id)
        setMessages(nextSess.messages || [])
        setView('chat')
        setDrawerOpen(false)
        setEditingTitle(false)
      } else {
        setCurrentSessionId(null)
        setMessages([])
        setView('chat')
        setDrawerOpen(false)
        setEditingTitle(false)
      }
    }
  }

  function commitTitle() {
    const v = titleDraft.trim()
    if (currentSessionId && v && v !== currentSession?.title) {
      renameSession(currentSessionId, v)
    }
    setEditingTitle(false)
  }

  const handleSend = async (textToSend, fileToSend, targetSessionId = currentSessionId, baseMessagesOverride = null) => {
    let content = (textToSend !== undefined ? textToSend : inputText).trim()
    let file = fileToSend !== undefined ? fileToSend : attachedFile

    if (/^(?:retry|try\s+again|resend|re-?run)[\s!.,?]*$/i.test(content) && !file && window.__lastAgentSubmit) {
      content = window.__lastAgentSubmit.text || content
      file = window.__lastAgentSubmit.file || null
    } else if (content || file) {
      window.__lastAgentSubmit = { text: content, file: file || null }
    }

    if (!content && !file) return

    const isFreshSession = view === 'home' || !targetSessionId
    const activeId = isFreshSession ? generateId() : targetSessionId
    if (isFreshSession) {
      setCurrentSessionId(activeId)
      setView('chat')
    }

    const initialTitle = formatSmartTitle(content, file?.name)
    const newSession = {
      id: activeId,
      title: initialTitle,
      timestamp: new Date().toISOString(),
      date: 'TODAY',
      updatedAt: Date.now(),
      messages: []
    }

    const userMessage = {
      id: generateId(),
      role: 'user',
      text: content,
      fileName: file ? file.name : null,
      fileSize: file ? `${(file.size / 1024).toFixed(1)} KB` : null
    }

    const baseMsgs = baseMessagesOverride !== null
      ? baseMessagesOverride
      : ((!isFreshSession && currentSession && currentSession.id === activeId)
        ? (currentSession.messages || [])
        : (isFreshSession ? [] : messages))
    const nextMessages = [...baseMsgs, userMessage]

    setMessages(nextMessages)
    setInputText('')
    setAttachedFile(null)
    setIsThinking(true)

    // Immediately register/update the session so it persists right away in sidebar & localStorage
    setSessions(sPrev => {
      const existing = sPrev.find(s => s.id === activeId)
      const updated = existing
        ? { ...existing, updatedAt: Date.now(), messages: nextMessages }
        : { ...newSession, messages: nextMessages }
      return [updated, ...sPrev.filter(s => s.id !== activeId)]
    })

    // Build history for API
    const history = baseMsgs.map(m => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.role === 'user' ? m.text : (m.data?.summary || m.data?.message || 'Indexed document')
    }))

    try {
      const [response] = await Promise.all([
        tagContent({ file, text: content, conversationHistory: history }),
        new Promise(res => setTimeout(res, 900))
      ])

      const docMeta = response.document_metadata
      const updatedUserMsg = docMeta && (userMessage.fileName || file)
        ? {
            ...userMessage,
            documentMetadata: docMeta,
            file: { name: userMessage.fileName, size: file?.size, ...docMeta }
          }
        : userMessage

      const aiMessage = {
        id: generateId(),
        role: 'ai',
        status: response.status,
        data: response.data || response,
        guardrails: response.guardrails,
        fileName: response.file_name || (file ? file.name : null),
        documentMetadata: docMeta,
        isNew: true
      }

      const finalMessages = [...nextMessages.slice(0, -1), updatedUserMsg, aiMessage]
      setMessages(finalMessages)

      setSessions(sPrev => {
        const target = sPrev.find(s => s.id === activeId) || newSession
        let updatedTitle = target.title
        if (!target.titleLocked) {
          const aiTitle = _extractAiSemanticTitle(response.data || response) || _extractAiSemanticTitle({ title: response.data?.basic?.title })
          if (aiTitle) {
            updatedTitle = aiTitle
          } else if (content && !isGenericGreeting(content)) {
            updatedTitle = formatSmartTitle(content)
          }
        }
        const updated = {
          ...target,
          title: updatedTitle,
          updatedAt: Date.now(),
          messages: finalMessages
        }
        return [updated, ...sPrev.filter(s => s.id !== activeId)]
      })
    } catch (err) {
      const errorMsg = {
        id: generateId(),
        role: 'ai',
        status: 'error',
        data: {
          type: 'chat',
          message: `INDEX encountered an error: ${err.response?.data?.detail || err.message || 'Unknown error'}`
        },
        isNew: true
      }
      const errMessages = [...nextMessages, errorMsg]
      setMessages(errMessages)
      setSessions(sPrev => {
        const target = sPrev.find(s => s.id === activeId) || newSession
        const updated = { ...target, updatedAt: Date.now(), messages: errMessages }
        return [updated, ...sPrev.filter(s => s.id !== activeId)]
      })
    } finally {
      setIsThinking(false)
    }
  }

  return (
    <div className="app">
      <div className="aurora" />
      <div className="radialPattern" />

      {/* HOME LANDING VIEW */}
      {view === 'home' && (
        <section id="home">
          <header>
            <div className="word" onClick={goHome} style={{ cursor: 'pointer' }}>INDEX</div>
            <button className="enter" onClick={() => openNewChat()} type="button">
              ENTER WORKSPACE ↗
            </button>
          </header>

          <main className="home">
            <div className="heroGroup">
              <div className="eyebrow">METADATA TAGGER</div>
              <h1>
                Know the content.<br />
                <span>Find it faster.</span>
              </h1>
              <p className="sub">
                A focused AI space for ideas, questions and conversations worth returning to.
              </p>

              {/* Big Home Prompt */}
              <div className="promptGlow">
                <div className="prompt">
                  <input
                    ref={homeFileInputRef}
                    type="file" accept={ACCEPT_ATTR}
                    className="fileInput"
                    onChange={e => {
                      if (e.target.files && e.target.files[0]) {
                        const _ok = guardSingleFile(e.target.files[0]); if (_ok) setAttachedFile(_ok); e.target.value = ""
                      }
                    }}
                  />
                  <button
                    className="startAttach"
                    type="button"
                    aria-label="Add file"
                    title="Add file"
                    onClick={() => homeFileInputRef.current?.click()}
                  >
                    <svg className="icon" viewBox="0 0 24 24">
                      <path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.3-9.3a4 4 0 0 1 5.7 5.7l-9.3 9.3a2 2 0 0 1-2.8-2.8l8.6-8.6" />
                    </svg>
                  </button>

                  <input
                    placeholder="Ask INDEX or attach a file to tag..."
                    value={homeInputText}
                    onChange={e => setHomeInputText(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        openNewChat(homeInputText, attachedFile)
                        setHomeInputText('')
                      }
                    }}
                  />

                  <button
                    className="send"
                    type="button"
                    aria-label="Send"
                    onClick={() => {
                      openNewChat(homeInputText, attachedFile)
                      setHomeInputText('')
                    }}
                  >
                    <svg className="icon" viewBox="0 0 24 24">
                      <path d="M5 12h13" />
                      <path d="m13 7 5 5-5 5" />
                    </svg>
                  </button>
                </div>
              </div>

              {attachedFile && (
                <div style={{ display: 'flex', justifyContent: 'center', width: '100%', marginTop: '14px' }}>
                  <div className="filePill show">
                    <svg className="icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.3-9.3a4 4 0 0 1 5.7 5.7l-9.3 9.3a2 2 0 0 1-2.8-2.8l8.6-8.6" />
                    </svg>
                    <span>Attached: {attachedFile.name}</span>
                    <button
                      style={{ background: 'none', border: 0, color: '#fca5a5', cursor: 'pointer', marginLeft: 8 }}
                      onClick={() => setAttachedFile(null)}
                      type="button"
                      aria-label="Remove attachment"
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* RECENT CONVERSATIONS (TAXORA STYLE: NO "Continue where you left off") */}
            <div className="recentGroup">
              <div className={`recentHead recentOnly${sessions.length === 0 ? ' recentEmpty' : ''}`}>
                <span>RECENT CONVERSATIONS</span>
              </div>

              <div className="cards">
                {sessions.length > 0 ? (
                  sessions.slice(0, 3).map(s => (
                    <button
                      key={s.id}
                      className="card"
                      type="button"
                      onClick={() => selectSession(s.id)}
                    >
                      <small>{formatTimestamp(s.timestamp || s.date)}</small>
                      <b>{s.title}</b>
                      <p>{getPreview(s.messages)}</p>
                    </button>
                  ))
                ) : (
                  <div className="card emptyCard">
                    <small>NOTHING YET</small>
                    <b>No conversations yet</b>
                    <p>Type a message or attach a file above to begin.</p>
                  </div>
                )}

                {sessions.length > 3 && (
                  <button
                    type="button"
                    className="seeMoreOnly"
                    onClick={() => { setDrawerOpen(window.innerWidth <= 768); setView('chat'); }}
                  >
                    SEE MORE <span>+</span>
                  </button>
                )}
              </div>
            </div>
          </main>
        </section>
      )}

      {/* CHAT / WORKSPACE VIEW */}
      {view === 'chat' && (
        <section className={`chatPage${drawerOpen ? ' drawerOpen' : ''}`}>
          {/* Scrim for Mobile Drawer */}
          <div
            className={`scrim${drawerOpen ? ' show' : ''}`}
            onClick={() => setDrawerOpen(false)}
          />

          <div className={`layout${viewerDoc ? ' withViewer' : ''}`}>
            <IndexSidebar
              sessions={sessions}
              currentSessionId={currentSessionId}
              isOpen={drawerOpen}
              onClose={() => setDrawerOpen(false)}
              onNew={() => openNewChat()}
              onLoad={selectSession}
              onRename={renameSession}
              onDelete={deleteSession}
            />

            <main className="chat">
              {/* Header: Title is directly editable on click (NO pencil icon) */}
              <div className="chatHead">
                <div>
                  <b>
                    {editingTitle ? (
                      <input
                        autoComplete="off"
                        autoFocus
                        className="titleInput"
                        value={titleDraft}
                        maxLength={60}
                        onChange={e => setTitleDraft(e.target.value)}
                        onBlur={commitTitle}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitTitle()
                          if (e.key === 'Escape') setEditingTitle(false)
                        }}
                      />
                    ) : (
                      <span
                        className="titleEditable"
                        title="Click to edit title"
                        onClick={() => {
                          setTitleDraft(currentSession?.title || 'New conversation')
                          setEditingTitle(true)
                        }}
                      >
                        {currentSession?.title || 'New conversation'}
                      </span>
                    )}
                  </b>
                  <small>METADATA INTELLIGENCE WORKSPACE</small>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    className="ghost mobileOnlyBtn"
                    type="button"
                    onClick={() => setDrawerOpen(prev => !prev)}
                  >
                    RECENT
                  </button>

                  <button
                    className="ghost"
                    type="button"
                    onClick={goHome}
                  >
                    <svg className="icon" viewBox="0 0 24 24" style={{ width: 14, height: 14, marginRight: 6 }}>
                      <path d="m3 10 9-7 9 7" />
                      <path d="M5 9v11h14V9" />
                    </svg>
                    <span>HOME</span>
                  </button>
                </div>
              </div>

              {/* Single Scrollable Messages Container */}
              <div className="messages" ref={messagesContainerRef}>
                {messages.length === 0 && !isThinking && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', color: '#849bb4', maxWidth: '520px', margin: '0 auto', padding: '24px' }}>
                    <div style={{ display: 'inline-flex', padding: '13px', borderRadius: '14px', background: 'rgba(7, 140, 255, 0.1)', border: '1px solid rgba(7, 140, 255, 0.25)', color: '#38bdf8', marginBottom: '14px' }}>
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                        <line x1="7" y1="7" x2="7.01" y2="7" />
                      </svg>
                    </div>
                    <b style={{ display: 'block', color: '#fff', fontSize: '18px' }}>Start a new metadata session with INDEX</b>
                    <p style={{ fontSize: '14.5px', lineHeight: '1.65', marginTop: '10px', marginBottom: 0 }}>
                      Drop any document, image, or poorly named file below to extract 30+ ISO 15836 Dublin Core, technical forensic, governance, and search-indexing attributes.
                    </p>
                  </div>
                )}

                {messages.map((msg, idx) => {
                  if (msg.role === 'user') {
                    const hasUserText = Boolean(msg.text && String(msg.text).trim() && !msg.text.startsWith('[Uploaded Document:') && !msg.text.startsWith('[File:'))
                    const isEditing = editingMsgId === msg.id
                    return (
                      <div key={msg.id} className="userMsgGroup">
                        <div className="bubble user">
                          {msg.fileName && (
                            <button
                              type="button"
                              className="userFileCard"
                              onClick={() => openDocument(msg.documentMetadata || {
                                name: msg.fileName,
                                filename: msg.fileName,
                                size: msg.fileSize,
                                url: msg.documentMetadata?.url,
                                view_url: msg.documentMetadata?.view_url,
                                preview: msg.documentMetadata?.preview,
                                rawMeta: msg.documentMetadata
                              })}
                              title="Open document"
                            >
                              <div className="userFileHeader">
                                <div className="userFileLeft">
                                  <span className="userFileIcon" aria-hidden="true">
                                    <svg className="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                      <polyline points="14 2 14 8 20 8" />
                                    </svg>
                                  </span>
                                  <div className="userFileInfo">
                                    <span className="userFileName" title={msg.fileName}>{msg.fileName}</span>
                                    <span className="userFileMeta">{msg.fileSize || 'ASSET'}</span>
                                  </div>
                                </div>
                                <span className="userFileViewBtn">Open</span>
                              </div>
                            </button>
                          )}
                          {isEditing ? (
                            <div
                              className="userInlineWrap"
                              style={{
                                marginTop: msg.fileName ? '8px' : '0',
                                ...(editingSize ? { minWidth: `${editingSize.innerWidth}px`, minHeight: `${editingSize.height}px` } : {}),
                              }}
                            >
                              <div className="userInlineMirror" aria-hidden="true">{editingText + '\u200b'}</div>
                              <textarea
                                className="userInlineTextarea"
                                value={editingText}
                                onFocus={e => {
                                  const len = e.currentTarget.value.length
                                  e.currentTarget.setSelectionRange(len, len)
                                }}
                                onChange={e => setEditingText(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault()
                                    handleSaveEditUserText(idx, editingText)
                                  } else if (e.key === 'Escape') {
                                    setEditingMsgId(null)
                                    setEditingText('')
                                    setEditingSize(null)
                                  }
                                }}
                                autoFocus
                              />
                            </div>
                          ) : (
                            hasUserText && (
                              <div style={{ marginTop: msg.fileName ? '8px' : '0' }}>{msg.text}</div>
                            )
                          )}
                        </div>
                        {hasUserText && (
                          <div className="userMsgActions">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  className="userInlineCancelBtn"
                                  onClick={() => {
                                    setEditingMsgId(null)
                                    setEditingText('')
                                    setEditingSize(null)
                                  }}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className="userInlineSaveBtn"
                                  disabled={!editingText.trim()}
                                  onClick={() => handleSaveEditUserText(idx, editingText)}
                                >
                                  Send
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className={`userMsgActionBtn${copiedMsgId === msg.id ? ' copied' : ''}`}
                                  onClick={() => handleCopyUserText(msg.id, msg.text)}
                                  title={copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                                  aria-label="Copy"
                                >
                                  {copiedMsgId === msg.id ? (
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <polyline points="20 6 9 17 4 12" />
                                    </svg>
                                  ) : (
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                    </svg>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="userMsgActionBtn"
                                  onClick={e => handleStartEditUserText(msg.id, msg.text, e)}
                                  title="Edit"
                                  aria-label="Edit"
                                >
                                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M12 20h9" />
                                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                                  </svg>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  }

                  // AI Response Message
                  return (
                    <div key={msg.id} className="bubble ai">
                      <IndexResultCard
                        data={msg.data}
                        guardrails={msg.data?.guardrails || msg.guardrails}
                        fileName={msg.fileName}
                        documentMetadata={msg.documentMetadata}
                        onOpenDocument={openDocument}
                      />
                    </div>
                  )
                })}

                {/* Thinking Indicator (Matches LENS & Other Agents) */}
                {isThinking && (
                  <div className="thinking">
                    <span className="thinkName">INDEX</span>
                    <span className="bars">
                      <i /><i /><i /><i />
                    </span>
                  </div>
                )}
              </div>

              {/* Composer */}
              <div className="composerArea">
                {attachedFile && (
                  <div style={{ display: 'flex', justifyContent: 'center', width: '100%', margin: '0 auto 10px' }}>
                    <div className="attachedRow composerAttached">
                      <span className="attachChip">
                        <span className="attachName">{attachedFile.name}</span>
                        <button
                          type="button"
                          className="attachRemove"
                          aria-label={`Remove ${attachedFile.name}`}
                          onClick={() => { setAttachedFile(null); if (chatFileInputRef.current) chatFileInputRef.current.value = '' }}
                        >
                          ×
                        </button>
                      </span>
                    </div>
                  </div>
                )}
                <div className="composer">
                  <form onSubmit={e => {
                    e.preventDefault()
                    handleSend()
                  }}>
                    <input
                      ref={chatFileInputRef}
                      type="file" accept={ACCEPT_ATTR}
                      className="fileInput"
                      onChange={e => {
                        const f = e.target.files?.[0]
                        const _ok = guardSingleFile(f); if (_ok) setAttachedFile(_ok)
                        e.target.value = ''
                      }}
                    />
                    <button
                      className="plus"
                      type="button"
                      aria-label="Add file"
                      title="Attach file (PDF, Word, TXT, CSV, JSON, HTML)"
                      onClick={() => chatFileInputRef.current?.click()}
                    >
                      <svg className="icon" viewBox="0 0 24 24">
                        <path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.3-9.3a4 4 0 0 1 5.7 5.7l-9.3 9.3a2 2 0 0 1-2.8-2.8l8.6-8.6" />
                      </svg>
                    </button>
                    <input
                      value={inputText}
                      onChange={e => setInputText(e.target.value)}
                      placeholder="Message INDEX or attach a document..."
                      maxLength={1000}
                      autoComplete="off"
                      aria-label="Message"
                      disabled={isThinking}
                    />
                    <button className="chatSend" type="submit" aria-label="Send" disabled={isThinking || (!inputText.trim() && !attachedFile)}>
                      <svg className="icon" viewBox="0 0 24 24">
                        <path d="M5 12h13" />
                        <path d="m13 7 5 5-5 5" />
                      </svg>
                    </button>
                  </form>
                </div>
                <div className="fine">
                  ENTERPRISE BFSI &bull; INDEX METADATA TAGGER &bull; SECURE &bull; SANITIZED
                </div>
              </div>
            </main>
            <DocumentViewer doc={viewerDoc} onClose={() => setViewerDoc(null)} />
          </div>
        </section>
      )}
    </div>
  )
}
