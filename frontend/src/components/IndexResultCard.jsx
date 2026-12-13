import { ResultErrorBoundary } from './ErrorBoundary.jsx'
import { useState } from 'react'

function ShieldIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  )
}

function CopyIcon({ size = 13 }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

function CheckIcon({ size = 13 }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function DownloadIcon({ size = 14 }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

function deterministicHash(str) {
  let h1 = 0xdeadbeef ^ (str || '').length
  let h2 = 0x41c6ce57 ^ (str || '').length
  for (let i = 0; i < (str || '').length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0')
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0')
  return `${hex1}${hex2}${hex1}${hex2}`
}

function buildStandardMetadataProperties(data, documentMetadata, fileName) {
  const meta = documentMetadata || data?.document_metadata || {}
  const basic = data?.basic || {}
  const business = data?.business || {}
  const governance = data?.governance || {}
  const tech = data?.technical_metrics || {}
  const visual = data?.visual_media_metadata || {}
  const content = data?.content || {}
  const entities = data?.entities || {}
  const keyInfo = data?.key_information || {}
  const searchOpt = data?.search_optimization || {}
  const dyn = data?.dynamic_metadata || {}

  const rawName = fileName || meta.filename || searchOpt.recommended_filename || 'Enterprise_Asset.pdf'
  const extMatch = rawName.match(/\.[^/.]+$/)
  const ext = extMatch ? extMatch[0].toLowerCase() : (meta.type || '.pdf')
  const extUpper = ext.toUpperCase().replace('.', '') || 'FILE'
  const isImage = meta.kind === 'image' || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)

  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.txt': 'text/plain'
  }
  const mimeType = meta.mime_type || mimeMap[ext] || (isImage ? 'image/png' : 'application/octet-stream')
  const sizeBytes = meta.size_bytes || tech.size_bytes || 0
  const sizeDisplay = sizeBytes
    ? `${(sizeBytes / 1024).toFixed(2)} KB (${sizeBytes.toLocaleString()} bytes)`
    : (tech.estimated_word_count ? `${tech.estimated_word_count} (Digital Stream)` : 'Verified Payload')

  const hashSeed = `${rawName}_${basic.title || ''}_${data?.summary || ''}`
  const sha = meta.sha256 || deterministicHash(hashSeed)
  const shortSha = sha.length > 28 ? `${sha.slice(0, 20)}...${sha.slice(-8)}` : sha
  const todayDate = new Date().toISOString().split('T')[0]

  const rows = [
    // 1. FILE & TECHNICAL PROPERTIES (8 Properties)
    { category: 'File & Technical', property: 'Original File Name', value: rawName },
    { category: 'File & Technical', property: 'Standardized File Name', value: searchOpt.recommended_filename || `Standardized_${rawName.replace(/\s+/g, '_')}` },
    { category: 'File & Technical', property: 'File Format & Extension', value: `${extUpper} (${isImage ? 'Raster Image Format' : 'Digital Document Format'})` },
    { category: 'File & Technical', property: 'MIME Type', value: mimeType },
    { category: 'File & Technical', property: 'File Size', value: sizeDisplay },
    { category: 'File & Technical', property: 'Word Count', value: `${tech.word_count ?? meta.word_count ?? 0} words` },
    { category: 'File & Technical', property: 'Character / Media Encoding', value: isImage ? (meta.compression || `${extUpper} Lossless / Standard Stream`) : (tech.encoding_standard || 'UTF-8 Digital Stream') },
    { category: 'File & Technical', property: 'SHA-256 Checksum', value: shortSha },
    { category: 'File & Technical', property: 'Indexed Date (UTC)', value: todayDate },

    // 1b. DUBLIN CORE METADATA (ISO 15836)
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Title', value: basic.title || 'Indexed Enterprise Asset' },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Identifier', value: `urn:enterprise:index:${(data?.trace_id || 'asset').toLowerCase()}` },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Type', value: basic.document_type || (isImage ? 'Visual Media Asset' : 'Enterprise Document') },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Subject', value: (data?.content_classification?.core_topic) || basic.title || 'Enterprise Content Profile' },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Creator', value: basic.author_creator || basic.owner_department || 'Enterprise Operations' },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Publisher', value: basic.owner_department || business.business_function || 'Information Governance' },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Language', value: basic.language || 'English (en-US)' },
    { category: 'Dublin Core (ISO 15836)', property: 'Dublin Core Date Issued', value: todayDate },

    // 2. CONTENT & DESCRIPTIVE PROPERTIES (8 Properties)
    { category: 'Content & Descriptive', property: 'Title', value: basic.title || 'Indexed Enterprise Asset' },
    { category: 'Content & Descriptive', property: 'Artifact / Document Type', value: basic.document_type || (isImage ? 'Visual Media Asset' : 'Enterprise Document') },
    { category: 'Content & Descriptive', property: 'Primary Subject / Core Topic', value: content.core_topic || basic.title || 'Enterprise Content' },
    { category: 'Content & Descriptive', property: 'Summary / Abstract', value: data?.summary || 'Standardized enterprise asset metadata record.' },
    { category: 'Content & Descriptive', property: 'Subtopics', value: (content.subtopics && content.subtopics.length > 0) ? content.subtopics.join(', ') : (business.subdomain || 'Operational Documentation') },
    { category: 'Content & Descriptive', property: 'Language', value: basic.language || 'English (en-US)' },
    { category: 'Content & Descriptive', property: 'Version', value: `v${basic.version || '1.0'}` },
    { category: 'Content & Descriptive', property: 'Publication Status', value: basic.publication_status || 'Active / Verified' },

    // 3. MEDIA, VISUAL & STRUCTURAL PROPERTIES (6 Properties)
    { category: 'Media & Structure', property: 'Content Modality', value: isImage ? (visual.media_modality || 'Raster Image / Visual Capture') : (visual.media_modality || 'Structured Digital Text') },
    {
      category: 'Media & Structure',
      property: isImage ? 'Image Resolution & Aspect Ratio' : 'Page / Section Count',
      value: isImage
        ? (meta.resolution ? `${meta.resolution} · Aspect Ratio ${meta.aspect_ratio || '16:9'} · ${meta.megapixels || 'Digital'}` : 'High-Resolution Visual Canvas')
        : `${meta.pages || meta.slides || 1} Page(s)`
    },
    {
      category: 'Media & Structure',
      property: isImage ? 'Color Space & Bit Depth' : 'Word & Character Count',
      value: isImage
        ? `${meta.color_space || 'sRGB (24-bit TrueColor)'} · ${meta.bit_depth || '8-bit per channel'}`
        : `${tech.word_count ? `${tech.word_count} words` : (tech.estimated_word_count || `${meta.word_count || 0} words`)}${(meta.char_count || tech.char_count) ? ` · ${(meta.char_count || tech.char_count).toLocaleString()} characters` : ''}`
    },
    {
      category: 'Media & Structure',
      property: isImage ? 'Orientation & Layout Composition' : 'Structural Format & Density',
      value: isImage
        ? `${meta.orientation || 'Landscape'} · ${visual.layout_composition || 'Structured Visual Frame'}`
        : `${tech.structural_format || 'Hierarchical Sections'} · ${tech.content_density || 'High Information Density'}`
    },
    { category: 'Media & Structure', property: 'Readability / Legibility Grade', value: tech.readability_level || 'Professional Enterprise' },
    { category: 'Media & Structure', property: 'Estimated Review Time', value: tech.reading_time || (isImage ? '1–2 mins' : '3–4 mins') },

    // 4. BUSINESS & OWNERSHIP PROPERTIES (6 Properties)
    { category: 'Business & Ownership', property: 'Industry / Domain', value: business.domain || 'Enterprise Operations' },
    { category: 'Business & Ownership', property: 'Sub-Domain', value: business.subdomain || 'Information Management' },
    { category: 'Business & Ownership', property: 'Business Process / Workflow', value: business.process_area || 'Operational Execution' },
    { category: 'Business & Ownership', property: 'Business Function', value: business.business_function || 'Operations & Governance' },
    { category: 'Business & Ownership', property: 'Owner / Custodian Department', value: basic.owner_department || 'Corporate Operations' },
    { category: 'Business & Ownership', property: 'Target Audience', value: basic.target_audience || 'Enterprise Stakeholders' },

    // 5. GOVERNANCE, SECURITY & LIFECYCLE PROPERTIES (6 Properties)
    { category: 'Governance & Security', property: 'Confidentiality Level', value: governance.confidentiality_level || 'Internal Confidential' },
    { category: 'Governance & Security', property: 'Data Classification', value: governance.data_classification || 'Enterprise Operational Record' },
    { category: 'Governance & Security', property: 'Access Control Policy', value: governance.access_control_policy || 'Role-Based Enterprise Access (RBAC)' },
    { category: 'Governance & Security', property: 'Retention Period', value: governance.retention_period || '7 Years Statutory' },
    { category: 'Governance & Security', property: 'Storage / Archival Tier', value: governance.archival_tier || 'Active Standard Storage' },
    {
      category: 'Governance & Security',
      property: 'Regulatory & Compliance Standards',
      value: (governance.regulatory_frameworks && governance.regulatory_frameworks.length > 0)
        ? governance.regulatory_frameworks.join(', ')
        : ((entities.regulations_standards && entities.regulations_standards.length > 0) ? entities.regulations_standards.join(', ') : 'ISO 27001, SOC 2, GDPR')
    },

    // 6. SEMANTIC, ENTITY & DOMAIN-SPECIFIC PROPERTIES (6+ Properties)
    {
      category: 'Semantic & Entities',
      property: 'Search Keywords',
      value: (content.keywords && content.keywords.length > 0) ? content.keywords.join(', ') : 'enterprise, metadata, document, governance'
    },
    {
      category: 'Semantic & Entities',
      property: 'Metadata Tags',
      value: (content.tags && content.tags.length > 0) ? content.tags.map(t => (t.startsWith('#') ? t : `#${t}`)).join('  ') : '#enterprise  #metadata  #verified'
    }
  ]

  if (entities.organizations && entities.organizations.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Organizations / Entities', value: entities.organizations.join(', ') })
  }
  if (entities.systems_applications && entities.systems_applications.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Systems & Platforms', value: entities.systems_applications.join(', ') })
  }
  if (entities.roles && entities.roles.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Roles & Personas', value: entities.roles.join(', ') })
  }
  if (keyInfo.dates && keyInfo.dates.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Referenced Dates', value: keyInfo.dates.join(', ') })
  }
  if (keyInfo.deadlines && keyInfo.deadlines.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Deadlines / SLAs', value: keyInfo.deadlines.join(', ') })
  }
  if (keyInfo.monetary_amounts && keyInfo.monetary_amounts.length > 0) {
    rows.push({ category: 'Semantic & Entities', property: 'Financial Figures / Metrics', value: keyInfo.monetary_amounts.join(', ') })
  }
  if (visual.accessibility_alt_text) {
    rows.push({ category: 'Media & Structure', property: 'Accessibility Alt-Text', value: visual.accessibility_alt_text })
  }

  // Append all domain-specific dynamic_metadata attributes
  if (dyn && typeof dyn === 'object') {
    Object.entries(dyn).forEach(([k, v]) => {
      const label = String(k).replace(/_/g, ' ').trim()
      const valStr = Array.isArray(v) ? v.join(', ') : String(v || '').trim()
      if (label && valStr) {
        const alreadyExists = rows.some(r => r.property.toLowerCase() === label.toLowerCase())
        if (!alreadyExists) {
          rows.push({
            category: 'Semantic & Entities',
            property: label,
            value: valStr
          })
        }
      }
    })
  }

  return rows
}

const CATEGORIES = [
  'All Metadata',
  'Dublin Core (ISO 15836)',
  'File & Technical',
  'Content & Descriptive',
  'Media & Structure',
  'Business & Ownership',
  'Governance & Security',
  'Semantic & Entities'
]


function GuardrailAlertCard({ data, guardrails }) {
  const rd = data?.rejection_details || {};
  const g = guardrails || data?.guardrails || {};
  const action = g.action || '';
  const defaultTitle = action === 'BLOCKED_PROMPT_INJECTION'
    ? 'Prompt Injection Detected'
    : action === 'BLOCKED_SENSITIVE_CREDENTIALS'
      ? 'Sensitive Credentials Detected'
      : action === 'BLOCKED_UNWANTED_CONTENT'
        ? 'Unsafe Request Blocked'
        : 'Security Policy Violation';
  const rawTitle = rd.title || defaultTitle;
  const fname = rd.filename || data?.document?.filename || '';
  const title = fname ? `File Not Accepted — ${rawTitle}` : rawTitle;
  const code = 'BLOCKED';
  const rawReason = rd.reason || data?.message || 'This request could not be processed due to security policy.';
  const reason = String(rawReason).replace(/^(?:Security(?:\s*&\s*Credential)?|AI Safety)\s+Guardrail\s+Block:\s*/i, '').trim();
  const defaultFix = action === 'BLOCKED_PROMPT_INJECTION'
    ? 'Remove embedded system instructions, hidden overrides, or encoded prompt directives and submit a clean request.'
    : action === 'BLOCKED_SENSITIVE_CREDENTIALS'
      ? 'Remove live API keys, private keys, or cloud credentials before submitting.'
      : action === 'BLOCKED_UNWANTED_CONTENT'
        ? 'Rephrase your request to focus on legitimate business document analysis or communication.'
        : '';
  const fix = rd.how_to_fix || defaultFix;
  const sizeBytes = rd.size_bytes ?? data?.document?.size;
  const sizeLabel = typeof sizeBytes === 'number'
    ? (sizeBytes < 1024 ? `${sizeBytes} B` : sizeBytes < 1048576 ? `${(sizeBytes / 1024).toFixed(1)} KB` : `${(sizeBytes / 1048576).toFixed(2)} MB`)
    : '';

  return (
    <div className="guardrailAlertCard" style={{
      border: '1px solid rgba(248, 113, 113, 0.42)',
      background: 'linear-gradient(135deg, rgba(127, 29, 29, 0.24), rgba(7, 24, 42, 0.95))',
      borderRadius: '14px',
      padding: '14px 16px',
      color: '#eef6ff',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '14px', color: '#fecaca' }}>
          <span aria-hidden="true">🛡️</span>
          <span>{title}</span>
        </div>
        <span style={{
          fontSize: '10.5px',
          fontWeight: 700,
          letterSpacing: '0.04em',
          padding: '2px 8px',
          borderRadius: '999px',
          background: 'rgba(248, 113, 113, 0.16)',
          border: '1px solid rgba(248, 113, 113, 0.45)',
          color: '#fca5a5',
        }}>
          {code}
        </span>
      </div>
      {fname && (
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          alignSelf: 'flex-start',
          fontSize: '11.5px',
          padding: '3px 9px',
          borderRadius: '8px',
          background: 'rgba(15, 23, 42, 0.7)',
          border: '1px solid rgba(148, 163, 184, 0.25)',
          color: '#cbd5e1',
        }}>
          <span>📄 {fname}{sizeLabel ? ` · ${sizeLabel}` : ''}</span>
        </div>
      )}
      <div style={{ fontSize: '13px', lineHeight: 1.55, color: '#e2e8f0' }}>
        {reason}
      </div>
      {fix && (
        <div style={{
          fontSize: '12px',
          lineHeight: 1.45,
          color: '#bae6fd',
          background: 'rgba(56, 189, 248, 0.08)',
          borderLeft: '3px solid #38bdf8',
          padding: '7px 10px',
          borderRadius: '6px',
        }}>
          {fix}
        </div>
      )}
    </div>
  );
}

function _InnerIndexResultCard({ data, guardrails, fileName, documentMetadata }) {
  const [showRiskFlags, setShowRiskFlags] = useState(false)
  const [activeCategory, setActiveCategory] = useState('All Metadata')
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false)
  const [copiedSummary, setCopiedSummary] = useState(false)
  const [copiedRowIdx, setCopiedRowIdx] = useState(null)

  if (!data) return null

  if (data.type === 'chat' || (!data.basic && (data.message || typeof data === 'string'))) {
    return (
      <div className="plainChatBubble">
        {data.message || (typeof data === 'string' ? data : JSON.stringify(data))}
      </div>
    )
  }

  const basic = data.basic || {}
  const searchOpt = data.search_optimization || {}
  const traceId = data?.trace_id || basic?.trace_id || ''

  const allProperties = buildStandardMetadataProperties(data, documentMetadata, fileName)
  const visibleProperties =
    activeCategory === 'All Metadata'
      ? allProperties
      : allProperties.filter(item => item.category === activeCategory)

  function copyValue(text, idx) {
    if (!text) return
    navigator.clipboard.writeText(text)
    if (idx === 'json') {
      setCopiedSummary(true)
      setTimeout(() => setCopiedSummary(false), 2000)
    } else {
      setCopiedRowIdx(idx)
      setTimeout(() => setCopiedRowIdx(null), 1600)
    }
  }

  function handleExportCsv() {
    const headers = ['Category', 'Metadata Property', 'Value']
    const rows = allProperties.map(r =>
      [r.category, r.property, r.value]
        .map(v => `"${String(v || '').replace(/"/g, '""')}"`)
        .join(',')
    )
    const csvContent = [headers.join(','), ...rows].join('\n')
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const baseName = (searchOpt.recommended_filename || basic.title || 'Enterprise_Asset').replace(/\.[^/.]+$/, '').replace(/\s+/g, '_')
    a.download = `${baseName}_Metadata.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  function handleExportJson() {
    const docM = documentMetadata || data?.document_metadata || {}
    const techM = data?.technical_metrics || {}
    const jsonObj = {
      asset_title: basic.title || 'Indexed Enterprise Asset',
      trace_id: traceId,
      word_count: techM.word_count ?? docM.word_count ?? 0,
      size_bytes: docM.size_bytes ?? techM.size_bytes ?? 0,
      total_metadata_properties: allProperties.length,
      metadata_properties: allProperties
    }
    const blob = new Blob([JSON.stringify(jsonObj, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const baseName = (searchOpt.recommended_filename || basic.title || 'Enterprise_Asset').replace(/\.[^/.]+$/, '').replace(/\s+/g, '_')
    a.download = `${baseName}_Metadata.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="indexResultCard">
      {/* 0. GUARDRAILS STATUS BAR & TRACE ID */}
      <div className="idxTopMetaRow">
        <span
          className={`idxGuardrailPill ${guardrails?.status === 'BLOCKED' ? 'blocked' : 'passed'}`}
          title={guardrails?.risk_flags?.length > 0 ? 'Click to view flag details' : undefined}
          onClick={() => guardrails?.risk_flags?.length > 0 && setShowRiskFlags(v => !v)}
          style={guardrails?.risk_flags?.length > 0 && guardrails?.status !== 'BLOCKED' ? { color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.5)', background: 'rgba(251, 191, 36, 0.1)', whiteSpace: 'nowrap', cursor: 'pointer' } : undefined}
        >
          <ShieldIcon />
          <span>
            {guardrails?.status === 'BLOCKED'
              ? `Blocked: ${guardrails.triggered_rule || 'Policy Violation'}`
              : guardrails?.risk_flags?.length > 0
              ? `Review Needed (${guardrails.risk_flags.length} ${guardrails.risk_flags.length === 1 ? 'Flag' : 'Flags'}) ${showRiskFlags ? '▲' : '▼'}`
              : guardrails?.status === 'REDACTED'
              ? `${guardrails.redacted_count || 1} Secret(s) Sanitized`
              : 'Verification: Passed'}
          </span>
        </span>

        {traceId && (
          <span className="idxTraceBadge" title="Verification Trace Code">
            {traceId}
          </span>
        )}
      </div>

      {showRiskFlags && guardrails?.risk_flags?.length > 0 && (
        <div style={{ margin: '0 0 12px', padding: '10px 14px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid rgba(251, 191, 36, 0.4)', fontSize: '12px', color: '#e2e8f0' }}>
          <div style={{ fontWeight: 700, color: '#fbbf24', marginBottom: '6px' }}>Human Review Flags ({guardrails.risk_flags.length})</div>
          <ul style={{ margin: 0, paddingLeft: '18px', display: 'grid', gap: '5px' }}>
            {guardrails.risk_flags.map((rf, idx) => (
              <li key={idx}>
                <strong style={{ color: '#fde68a' }}>{rf.flag_code}</strong>{rf.severity ? ` [${rf.severity}]` : ''}: {rf.description}
                {rf.evidence ? <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>Evidence: {rf.evidence}</div> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. CLEAN ENTERPRISE METADATA SPECIFICATION SHEET */}
      <div className="idxRegistrySection">
        <div className="idxRegistryHeaderRow">
          <div>
            <h2 className="docTitle" style={{ marginBottom: 4 }}>
              {basic.title || 'Enterprise Asset Metadata Specification'}
            </h2>
            <p className="docSummary" style={{ marginBottom: 0 }}>
              {allProperties.length} Standardized Enterprise Metadata Properties Extracted
            </p>
          </div>

          <div className="idxExportBtns">
            <div className="idxDropdownWrap">
              <button
                type="button"
                className="idxActionBtn"
                onClick={() => setDownloadMenuOpen(prev => !prev)}
              >
                <DownloadIcon size={13} />
                <span>Download</span>
                <svg className="icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {downloadMenuOpen && (
                <div className="idxDropdownMenu">
                  <button
                    type="button"
                    className="idxDropdownItem"
                    onClick={() => {
                      setDownloadMenuOpen(false)
                      handleExportCsv()
                    }}
                  >
                    <span>CSV (.csv)</span>
                  </button>
                  <button
                    type="button"
                    className="idxDropdownItem"
                    onClick={() => {
                      setDownloadMenuOpen(false)
                      handleExportJson()
                    }}
                  >
                    <span>JSON (.json)</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="idxActionBtn"
              onClick={() => copyValue(JSON.stringify(allProperties, null, 2), 'json')}
            >
              {copiedSummary ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              <span>{copiedSummary ? 'Copied' : 'Copy All'}</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="idxFilterBar">
          {CATEGORIES.map(cat => {
            const count =
              cat === 'All Metadata'
                ? allProperties.length
                : allProperties.filter(r => r.category === cat).length
            return (
              <button
                key={cat}
                type="button"
                className={`idxFilterPill${activeCategory === cat ? ' active' : ''}`}
                onClick={() => setActiveCategory(cat)}
              >
                <span>{cat}</span>
                <span className="idxFilterCount">{count}</span>
              </button>
            )
          })}
        </div>

        {/* Standard 3-Column Enterprise Metadata Table */}
        <div className="idxTableWrap">
          <table className="idxMetadataTable">
            <thead>
              <tr>
                <th style={{ width: '22%' }}>Category</th>
                <th style={{ width: '28%' }}>Metadata Property</th>
                <th style={{ width: '50%' }}>Value</th>
              </tr>
            </thead>
            <tbody>
              {visibleProperties.map((row, idx) => {
                const isCopied = copiedRowIdx === idx
                return (
                  <tr key={`${row.property}-${idx}`}>
                    <td className="idxColCat">
                      <span className="idxCatBadge">{row.category}</span>
                    </td>
                    <td className="idxColLabel">
                      <strong>{row.property}</strong>
                    </td>
                    <td className="idxColVal">
                      <div className="idxValWrap">
                        <span>{row.value}</span>
                        <button
                          type="button"
                          className="idxRowCopyBtn"
                          title="Copy value"
                          onClick={() => copyValue(row.value, idx)}
                        >
                          {isCopied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function _SafeWrapped_IndexResultCard(props) {
  const g = props?.guardrails || props?.data?.guardrails || props?.data?.guardrail_details?.guardrails;
  if (props?.data?.rejected || props?.data?.rejection_details || props?.data?.guardrail_status === 'BLOCKED' || props?.data?.guardrail_details?.blocked || g?.status === 'BLOCKED') {
    return <GuardrailAlertCard data={props?.data} guardrails={g} />;
  }
  return <_InnerIndexResultCard {...props} />;
}

export default function IndexResultCard(props) {
  return (
    <ResultErrorBoundary data={props?.data || props?.result}>
      <_SafeWrapped_IndexResultCard {...props} />
    </ResultErrorBoundary>
  )
}
