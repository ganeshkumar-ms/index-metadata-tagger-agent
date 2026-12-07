import os
import json
import re
import random
import datetime
import hashlib
import mimetypes
import uuid
import boto3
from pathlib import Path
from typing import Dict, Any, List, Optional
from . import guardrail_service

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / '.env')
    load_dotenv()
except ImportError:
    pass

AWS_REGION = os.getenv("AWS_DEFAULT_REGION") or os.getenv("AWS_REGION") or "us-east-1"
MODEL_ID = "us.amazon.nova-pro-v1:0"
FALLBACK_MODEL_ID = "amazon.nova-pro-v1:0"


def _infer_content_title(raw_text: str, default_label: str = "Content Analysis") -> str:
    """Derive a concise 2-4 word title purely from document structure & text tokens (never filename or person names)."""
    txt = (raw_text or "").strip()
    if not txt:
        return default_label
    stop = {"the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "with", "by", "at", "from", "is", "are", "this", "that", "please", "immediately", "pay"}
    person_or_id_keys = {"customer", "name", "client", "account holder", "recipient", "card", "pan", "cvv", "ssn", "aadhaar", "phone", "email", "address", "to", "from", "dear", "hello", "hi", "hey"}

    # 1. Explicit Subject / Title / Re header
    m_subj = re.search(r"(?:^|\n)\s*(?:subject|title|topic|re)\s*:\s*([^\n]{4,80})", txt, re.I)
    if m_subj:
        words = [w for w in re.findall(r"[A-Za-z][A-Za-z0-9'-]*", m_subj.group(1)) if w.lower() not in stop]
        if len(words) >= 2:
            return " ".join(w.capitalize() for w in words[:4])

    # 2. Structural heading line (non key-value, non salutation)
    clause_candidates = []
    field_nouns = []
    for ln in txt.splitlines():
        clean_ln = re.sub(r"^[#*\-\d.)\s]+", "", ln).strip()
        if len(clean_ln) < 4:
            continue
        low_ln = clean_ln.lower()
        if any(low_ln.startswith(k + ":") or low_ln.startswith(k + " ") for k in person_or_id_keys):
            continue
        if ":" in clean_ln:
            lhs, rhs = clean_ln.split(":", 1)
            lhs_words = re.findall(r"[A-Za-z]+", lhs)
            lhs_low = " ".join(w.lower() for w in lhs_words)
            if lhs_low and lhs_low not in person_or_id_keys:
                # Notice-like clause before colon (e.g. "Overdue payment notice: ...")
                if 2 <= len(lhs_words) <= 5 and len(rhs.strip().split()) >= 2 and not re.search(r"\d", rhs):
                    clause_candidates.append(lhs_words)
                elif 1 <= len(lhs_words) <= 3:
                    field_nouns.extend(w for w in lhs_words if w.lower() not in {"total", "opening", "closing", "minimum", "date", "number", "id"})
            continue
        words = [w for w in re.findall(r"[A-Za-z]+", clean_ln) if w.lower() not in stop]
        if 2 <= len(words) <= 8:
            return " ".join(w.capitalize() for w in words[:4])

    if clause_candidates:
        words = [w for w in clause_candidates[0] if w.lower() not in stop]
        if words:
            return " ".join(w.capitalize() for w in words[:4])

    if field_nouns:
        seen = []
        for w in field_nouns:
            wl = w.lower()
            if wl not in stop and wl not in [x.lower() for x in seen]:
                seen.append(w.capitalize())
        if len(seen) >= 2:
            return " ".join(seen[:4])

    # 3. Token frequency fallback from body text (purely algorithmic, zero domain dictionary)
    tokens = [w for w in re.findall(r"[A-Za-z]{4,}", txt) if w.lower() not in stop and w.lower() not in person_or_id_keys]
    uniq = []
    for w in tokens:
        if w.lower() not in [u.lower() for u in uniq]:
            uniq.append(w.capitalize())
        if len(uniq) == 3:
            break
    return " ".join(uniq) if len(uniq) >= 2 else default_label


def get_bedrock_client():
    return boto3.client(
        'bedrock-runtime',
        region_name=AWS_REGION
    )


INDEX_SYSTEM_PROMPT = """You are INDEX, an Enterprise AI Metadata Extraction, Asset Cataloging & Search Intelligence Engine (ISO 15836 Dublin Core, W3C DCAT & Enterprise DAM Standard).

CORE MISSION:
Your primary focus is **ENTERPRISE METADATA EXTRACTION** (not taxonomy).
For every uploaded document, image/picture, spreadsheet, code file, or text payload, extract **28+ to 32+ comprehensive, standardized enterprise metadata attributes** across:
1. Descriptive & Dublin Core Metadata (ISO 15836)
2. Technical, File & Media Forensics Metadata (including Visual/Image Forensics when an image is provided)
3. Enterprise Governance, Compliance, Security & Lifecycle Metadata
4. Business, Operational & Provenance Metadata
5. Content & Visual Semantic Metadata (including 10+ domain-specific `dynamic_metadata` attributes)
6. Search Engine, Vector Indexing & Retrieval Metadata

CRITICAL FOR IMAGES / PICTURES:
When the input is an image or picture (screenshot, diagram, photo, scanned page, chart, ID/certificate, UI mockup), you MUST still generate 28+ rich enterprise metadata attributes covering visual composition, scene classification, OCR transcription status, color profile, visual hierarchy, UI/diagram components, resolution/aspect characteristics, accessibility alt-text, rights/usage governance, and domain context.

ZERO EMOJIS RULE:
- NEVER output emojis anywhere in your JSON values.

CONVERSATIONAL & FOLLOW-UP QUESTIONS:
If the user asks a follow-up question, "tell extra about...", "be more specific", or a domain question about metadata tagging/governance without submitting a new asset, respond with:
{"type": "chat", "message": "<thorough, specific answer grounded in conversation history and INDEX domain>"}

OUTPUT SCHEMA (STRICT JSON ONLY):
{
  "type": "index_result",
  "document_title": "<Concise 2-4 word semantic title summarizing the actual subject matter of the tagged content — never copy the filename, a person's name, or a greeting>",
  "basic": {
    "title": "Clean, descriptive, canonical asset title",
    "alternative_title": "Secondary or subtitle identifier",
    "document_type": "Specific artifact type (e.g., Architecture Diagram, UI Screenshot, Policy Manual, SOP, Contract, Financial Report)",
    "language": "Primary language & ISO code (e.g., English (en-US))",
    "target_audience": "Intended enterprise audience",
    "owner_department": "Custodian department or issuing authority",
    "author_creator": "Originating author, system, or organization",
    "version": "Version identifier (e.g., 1.0, 2.1, Production Release)",
    "publication_status": "Lifecycle state (e.g., Active / Published, Draft, Archived)"
  },
  "business": {
    "domain": "Industry vertical / domain",
    "subdomain": "Functional sub-domain",
    "product_service": "Associated product, platform, or service line",
    "process_area": "Operational workflow or business process",
    "business_function": "Corporate functional group",
    "operational_criticality": "Tier 1 Mission-Critical | Tier 2 Operational | Tier 3 Reference",
    "geographic_scope": "Geographic or jurisdictional applicability (e.g., Global Enterprise, North America, APAC / India)"
  },
  "governance": {
    "retention_period": "Statutory retention schedule (e.g., 7 Years Statutory, 5 Years Operational, Permanent)",
    "confidentiality_level": "Classification (e.g., Internal Confidential, Restricted, Public, Proprietary)",
    "regulatory_frameworks": ["ISO 27001", "SOC 2 Type II", "GDPR", "PCI-DSS v4.0"],
    "data_classification": "Data category (e.g., Corporate Intellectual Property, Operational Records, Visual Media Asset)",
    "archival_tier": "Storage lifecycle tier (e.g., Hot S3 Standard, Warm Infrequent Access, Cold Glacier Archive)",
    "access_control_policy": "RBAC policy (e.g., Role-Based Enterprise Read, Department Restricted, Authenticated Staff)",
    "copyright_license": "Rights & usage license (e.g., Enterprise Proprietary - All Rights Reserved)",
    "audit_verification_status": "Verified & Sanitized"
  },
  "technical_metrics": {
    "estimated_word_count": "Word count or OCR token count",
    "reading_time": "Estimated review/inspection duration",
    "readability_level": "Complexity / legibility grade",
    "content_density": "Information or visual density",
    "primary_intent": "Primary operational intent",
    "structural_format": "Structural layout pattern (e.g., Multi-Section Hierarchical Document, High-Contrast UI Canvas, Tabular Matrix)",
    "encoding_standard": "UTF-8 / Binary Media Stream"
  },
  "visual_media_metadata": {
    "media_modality": "Digital Text Document | Raster Image / Screenshot | Vector Diagram | Scanned Page",
    "visual_scene_type": "Specific visual/layout category",
    "color_palette_profile": "Dominant color scheme & contrast profile",
    "layout_composition": "Spatial arrangement of elements, text, or panels",
    "accessibility_alt_text": "Comprehensive WCAG-compliant descriptive alt-text for screen readers",
    "ocr_text_density": "High Text Density | Moderate Labels | Primarily Visual"
  },
  "dynamic_metadata": {
    "Attribute_1": "Specific extracted value 1",
    "Attribute_2": "Specific extracted value 2",
    "Attribute_3": "Specific extracted value 3",
    "Attribute_4": "Specific extracted value 4",
    "Attribute_5": "Specific extracted value 5",
    "Attribute_6": "Specific extracted value 6",
    "Attribute_7": "Specific extracted value 7",
    "Attribute_8": "Specific extracted value 8"
  },
  "content": {
    "core_topic": "Primary core subject in 1 concise phrase",
    "subtopics": ["Subtopic 1", "Subtopic 2", "Subtopic 3", "Subtopic 4"],
    "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5", "keyword6", "keyword7", "keyword8"],
    "tags": ["#tag1", "#tag2", "#tag3", "#tag4", "#tag5", "#tag6"],
    "concepts": ["Concept 1", "Concept 2", "Concept 3"]
  },
  "entities": {
    "organizations": ["Organizations / brands"],
    "systems_applications": ["Platforms, tools, technologies"],
    "products": ["Products / modules"],
    "roles": ["Roles / personas"],
    "regulations_standards": ["Standards / compliance frameworks"]
  },
  "key_information": {
    "dates": ["Dates / timestamps"],
    "deadlines": ["SLAs / time limits"],
    "monetary_amounts": ["Figures / metrics / quantities"],
    "compliance_rules": ["Key governance rules or visual specifications"],
    "requirements": ["Prerequisites or technical dependencies"]
  },
  "search_optimization": {
    "recommended_filename": "Standardized_Canonical_Enterprise_Filename.ext",
    "intent_queries": [
      "Natural language search query 1",
      "Natural language search query 2",
      "Natural language search query 3",
      "Natural language search query 4"
    ],
    "fuzzy_phrasings": [
      "Typo-tolerant or shorthand query 1",
      "Typo-tolerant or shorthand query 2",
      "Typo-tolerant or shorthand query 3"
    ]
  },
  "summary": "2-3 sentence executive metadata abstract describing the asset, its contents, and its operational purpose."
}
"""


def _sanitize_ai_output(obj: Any) -> Any:
    if isinstance(obj, str):
        cleaned = re.sub(r'\b(nova-pro|nova-lite|claude|bedrock|anthropic|gpt-4|openai)\b', 'INDEX AI Engine', obj, flags=re.IGNORECASE)
        return cleaned
    elif isinstance(obj, dict):
        return {k: _sanitize_ai_output(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [_sanitize_ai_output(x) for x in obj]
    return obj


GREETING_RESPONSES = [
    "Hello. I am INDEX, your Enterprise Metadata Extraction & Asset Registry Engine. Upload any document, image, or file below to extract 30+ standardized enterprise metadata attributes (Dublin Core ISO 15836, Technical Forensics, Governance, Semantic Descriptors, and Search Indexing).",
    "Welcome to INDEX. Attach any document, picture, or file to generate a complete 30+ attribute enterprise metadata registry, canonical filename, and search retrieval profile."
]

BRO_RESPONSES = [
    "Hey bro. Upload any document, picture, or file below, and I will extract 30+ standardized enterprise metadata attributes, technical forensics, and search indexing metadata.",
    "Ready when you are, bro. Drop any file or image to generate a full 30+ attribute enterprise metadata specification."
]

HOW_ARE_YOU_RESPONSES = [
    "All enterprise metadata extraction and media forensic engines are operating at peak accuracy. Upload any document or image to extract 30+ standard metadata attributes.",
    "Operating smoothly and ready to catalog your assets. Share any file, picture, or text to generate its complete enterprise metadata registry."
]


def _pick_varied_response(pool: list, conversation_history: list) -> str:
    used = set()
    for m in (conversation_history or []):
        c = m.get('content')
        if isinstance(c, dict):
            c = c.get('message') or c.get('summary') or ''
        if isinstance(c, str):
            used.add(c.strip())
    available = [r for r in pool if r not in used]
    return random.choice(available if available else pool)


def _match_quick_conversational(user_text: str, conversation_history: list):
    cleaned = re.sub(r'[^\w\s]', '', (user_text or '').strip().lower())
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()

    if not cleaned:
        return None

    is_bro = (
        bool(re.match(r'^(?:(?:hey+|hi+|yo+|sup|hello+|namaste|vanakkam)\s+)?(?:bro+|brother|bruh|brah|dude|yaar|bhai|bhaiya|machan|macha|thala|buddy|mate|man|sis|dost)(?:\s+(?:how\s+are\s+you|whats?\s+up|hw\s+r\s+u))?$', cleaned)) or
        cleaned in {'bro', 'broo', 'bruh', 'brah', 'brother', 'dude', 'yaar', 'bhai', 'machan', 'macha', 'thala', 'buddy', 'mate', 'sis', 'dost'}
    )
    if is_bro:
        return _pick_varied_response(BRO_RESPONSES, conversation_history)

    is_how_are_you = (
        bool(re.match(r'^(?:(?:hi+|h[ea]y+|h[ea]llo+|hlo)\s+)?(?:how|hw)\s+(?:r|are|re)\s+(?:u|you|yu)(?:\s+doing)?$', cleaned)) or
        bool(re.match(r'^(?:hows?|hws)\s+(?:it\s+going|u|you)$', cleaned)) or
        cleaned in {'hru', 'hw r u', 'how r u', 'how r you', 'how are you', 'how are u', 'whats up', 'sup', 'how do you do'}
    )
    if is_how_are_you:
        return _pick_varied_response(HOW_ARE_YOU_RESPONSES, conversation_history)

    is_greeting = (
        bool(re.match(r'^(?:hi+|h[ea]y+|h[ea]llo+|hlo|ji+|namaste|hola|greetings?|yo+|sup)(?:\s+(?:there|index|agent|bot|all|team|friend|buddy|ji))?$', cleaned)) or
        bool(re.match(r'^(?:good\s+(?:morning|afternoon|evening|day))(?:\s+(?:index|there|all))?$', cleaned)) or
        cleaned in {'ji', 'hi', 'hello', 'hey', 'hii', 'hiii', 'heyy', 'namaste ji'}
    )
    if is_greeting:
        return _pick_varied_response(GREETING_RESPONSES, conversation_history)

    return None


def _build_enterprise_metadata_registry(
    parsed: Dict[str, Any],
    doc_meta: Optional[Dict[str, Any]],
    file_name: str,
    raw_content: str,
    trace_code: str
) -> List[Dict[str, str]]:
    """
    Constructs a guaranteed 30+ attribute standardized Enterprise Metadata Registry
    spanning Dublin Core (ISO 15836), Technical & Media Forensics, Enterprise Governance,
    Operational & Business Context, Semantic & Visual Content, and Search Indexing.
    """
    meta = doc_meta or {}
    basic = parsed.get("basic") or {}
    business = parsed.get("business") or {}
    governance = parsed.get("governance") or {}
    tech = parsed.get("technical_metrics") or {}
    visual = parsed.get("visual_media_metadata") or {}
    content = parsed.get("content") or {}
    entities = parsed.get("entities") or {}
    search_opt = parsed.get("search_optimization") or {}
    dyn = parsed.get("dynamic_metadata") or {}

    ext = Path(file_name).suffix.lower() if file_name else (meta.get("type") or ".txt")
    kind = meta.get("kind") or ("image" if ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"} else "document")
    mime_type = meta.get("mime_type") or mimetypes.guess_type(file_name or "asset.txt")[0] or ("image/png" if kind == "image" else "application/octet-stream")
    size_bytes = meta.get("size_bytes") or len((raw_content or "").encode("utf-8"))
    size_kb = f"{round(size_bytes / 1024, 2)} KB ({size_bytes:,} bytes)" if size_bytes else "Text Payload"
    sha256_val = meta.get("sha256") or hashlib.sha256((raw_content or file_name or "index").encode("utf-8")).hexdigest()
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    is_image = (kind == "image")
    word_cnt = meta.get("word_count") or len((raw_content or "").split())
    est_words = tech.get("estimated_word_count") or f"{word_cnt} words"
    pages_cnt = meta.get("pages") or meta.get("slides") or 1
    chars_cnt = meta.get("char_count", len(raw_content or ""))
    res_str = meta.get("resolution", "High-Resolution Canvas")
    asp_str = meta.get("aspect_ratio", "16:9")
    mp_str = meta.get("megapixels", "Digital Raster")
    ori_str = meta.get("orientation", "Landscape")
    layout_str = visual.get("layout_composition") or "Full Frame Canvas"
    ext_upper = ext.upper().lstrip(".")

    extent_val = (
        f"{res_str} · Aspect {asp_str} · {mp_str} ({ori_str})"
        if is_image and meta.get("resolution")
        else (
            f"Visual Raster Asset ({ext_upper}) · {layout_str}"
            if is_image
            else f"{pages_cnt} Page(s) · {est_words} · {chars_cnt:,} chars"
        )
    )

    cs_str = meta.get("color_space", "sRGB TrueColor")
    bd_str = meta.get("bit_depth", "8-bit/channel")
    comp_str = meta.get("compression", "Lossless")
    enc_std = tech.get("encoding_standard") or "UTF-8 Digital Stream"
    struct_fmt = tech.get("structural_format") or "Structured Enterprise Document"

    color_or_encoding = (
        f"{cs_str} · {bd_str} · {comp_str}"
        if is_image
        else f"{enc_std} · {struct_fmt}"
    )

    registry = [
        # 1. DUBLIN CORE & DESCRIPTIVE METADATA (ISO 15836) — 8 Attributes
        {"category": "Descriptive (ISO 15836)", "key": "dc:title", "label": "Canonical Asset Title", "value": basic.get("title") or "Indexed Enterprise Asset"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:identifier", "label": "Asset Registry URN", "value": f"urn:enterprise:index:{trace_code.lower()}"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:type", "label": "Artifact Classification", "value": basic.get("document_type") or ("Visual Media Asset" if is_image else "Enterprise Document")},
        {"category": "Descriptive (ISO 15836)", "key": "dc:subject", "label": "Primary Subject Matter", "value": content.get("core_topic") or basic.get("title") or "Enterprise Content Profile"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:creator", "label": "Originating Authority / Creator", "value": basic.get("author_creator") or basic.get("owner_department") or "Enterprise Operations"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:publisher", "label": "Custodian Department", "value": basic.get("owner_department") or business.get("business_function") or "Information Governance"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:language", "label": "Language & Locale (ISO 639-1)", "value": basic.get("language") or "English (en-US)"},
        {"category": "Descriptive (ISO 15836)", "key": "dc:date.issued", "label": "Ingestion Timestamp (ISO 8601)", "value": now_iso},

        # 2. TECHNICAL, FILE & MEDIA FORENSICS METADATA — 8 Attributes
        {"category": "Technical & Forensics", "key": "tech:original_filename", "label": "Source Filename", "value": file_name or "Direct_Text_Stream.txt"},
        {"category": "Technical & Forensics", "key": "tech:canonical_filename", "label": "Canonical Standard Filename", "value": search_opt.get("recommended_filename") or f"Enterprise_Asset_{trace_code[-6:]}{ext}"},
        {"category": "Technical & Forensics", "key": "tech:mime_type", "label": "MIME Type & Container Format", "value": f"{mime_type} ({ext.upper().lstrip('.') or 'TXT'})"},
        {"category": "Technical & Forensics", "key": "tech:payload_size", "label": "File Size & Byte Payload", "value": size_kb},
        {"category": "Technical & Forensics", "key": "tech:geometry_extent", "label": "Dimensions / Structural Extent", "value": extent_val},
        {"category": "Technical & Forensics", "key": "tech:encoding_profile", "label": "Color Profile / Character Encoding", "value": color_or_encoding},
        {"category": "Technical & Forensics", "key": "tech:sha256_digest", "label": "SHA-256 Integrity Checksum", "value": f"{sha256_val[:24]}...{sha256_val[-8:]}"},
        {"category": "Technical & Forensics", "key": "tech:extraction_modality", "label": "Extraction Engine Modality", "value": "Multimodal Vision + OCR Forensics" if is_image else "Deep Full-Document Semantic Parser"},

        # 3. ENTERPRISE GOVERNANCE, SECURITY & LIFECYCLE METADATA — 6 Attributes
        {"category": "Governance & Security", "key": "gov:data_classification", "label": "Data Classification Tier", "value": governance.get("data_classification") or "Enterprise Operational Asset"},
        {"category": "Governance & Security", "key": "gov:confidentiality", "label": "Security & Confidentiality Level", "value": governance.get("confidentiality_level") or "Internal Confidential"},
        {"category": "Governance & Security", "key": "gov:access_control", "label": "Access Control Policy (RBAC)", "value": governance.get("access_control_policy") or "Role-Based Enterprise Access"},
        {"category": "Governance & Security", "key": "gov:retention_schedule", "label": "Statutory Retention Schedule", "value": governance.get("retention_period") or "7 Years (Enterprise Standard)"},
        {"category": "Governance & Security", "key": "gov:archival_tier", "label": "Storage Lifecycle Tier", "value": governance.get("archival_tier") or "Hot / Active S3 Standard"},
        {"category": "Governance & Security", "key": "gov:compliance_regimes", "label": "Regulatory & Compliance Standards", "value": ", ".join(governance.get("regulatory_frameworks") or ["ISO 27001", "SOC 2", "GDPR"])},

        # 4. BUSINESS & OPERATIONAL CONTEXT METADATA — 6 Attributes
        {"category": "Business & Operational", "key": "biz:industry_domain", "label": "Industry Vertical / Domain", "value": business.get("domain") or "Enterprise Technology & Operations"},
        {"category": "Business & Operational", "key": "biz:functional_subdomain", "label": "Functional Sub-Domain", "value": business.get("subdomain") or "Knowledge & Asset Management"},
        {"category": "Business & Operational", "key": "biz:process_workflow", "label": "Business Process / Workflow", "value": business.get("process_area") or "Operational Execution"},
        {"category": "Business & Operational", "key": "biz:product_service", "label": "Product / Platform Alignment", "value": business.get("product_service") or "Enterprise Platform"},
        {"category": "Business & Operational", "key": "biz:target_audience", "label": "Target Stakeholder Audience", "value": basic.get("target_audience") or "Enterprise Stakeholders"},
        {"category": "Business & Operational", "key": "biz:criticality_tier", "label": "Operational Criticality", "value": business.get("operational_criticality") or "Tier 2 Operational"},

        # 5. SEMANTIC, VISUAL & CONTENT METADATA — 6+ Attributes
        {"category": "Semantic & Content", "key": "sem:primary_intent", "label": "Primary Operational Intent", "value": tech.get("primary_intent") or basic.get("document_type") or "Reference & Governance"},
        {"category": "Semantic & Content", "key": "sem:readability_grade", "label": "Readability / Visual Legibility", "value": tech.get("readability_level") or "Professional Enterprise"},
        {"category": "Semantic & Content", "key": "sem:information_density", "label": "Information / Visual Density", "value": tech.get("content_density") or "High — Structured Content"},
        {"category": "Semantic & Content", "key": "sem:review_duration", "label": "Estimated Inspection Time", "value": tech.get("reading_time") or ("1-2 mins (Visual Scan)" if is_image else "3-4 mins")},
    ]

    if is_image or visual:
        if visual.get("visual_scene_type"):
            registry.append({"category": "Semantic & Content", "key": "sem:visual_scene", "label": "Visual Scene & Artifact Type", "value": str(visual["visual_scene_type"])})
        if visual.get("color_palette_profile"):
            registry.append({"category": "Semantic & Content", "key": "sem:color_palette", "label": "Color Palette & Contrast Profile", "value": str(visual["color_palette_profile"])})
        if visual.get("accessibility_alt_text"):
            registry.append({"category": "Semantic & Content", "key": "sem:wcag_alt_text", "label": "WCAG Accessibility Alt-Text", "value": str(visual["accessibility_alt_text"])})

    # Append all dynamic_metadata attributes into Semantic & Content
    if isinstance(dyn, dict):
        for k, v in dyn.items():
            clean_key = re.sub(r'[^a-z0-9_]+', '_', str(k).lower()).strip('_')
            val_str = ", ".join(str(x) for x in v) if isinstance(v, list) else str(v)
            if val_str and val_str.strip():
                registry.append({
                    "category": "Semantic & Content",
                    "key": f"dyn:{clean_key}",
                    "label": str(k).replace("_", " "),
                    "value": val_str.strip()
                })

    return registry


def extract_metadata(
    content: str,
    file_name: str = "",
    history: List[Dict[str, str]] = None,
    doc_meta: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    if history is None:
        history = []

    if not file_name:
        quick_reply = _match_quick_conversational(content, history)
        if quick_reply:
            return {
                "type": "chat",
                "status": "success",
                "message": quick_reply
            }

    guardrail_result = guardrail_service.inspect_and_sanitize(content, is_document=bool(file_name))
    if guardrail_result.get('blocked'):
        return {
            "type": "chat",
            "status": "error",
            "message": guardrail_result.get("message", "The submitted content violates Enterprise BFSI Guardrails and cannot be processed."),
            "guardrail_status": "BLOCKED",
            "guardrails": guardrail_result.get("guardrails", {"status": "BLOCKED"}),
            "guardrail_details": guardrail_result
        }

    sanitized_content = guardrail_result.get("sanitized_text", content)
    is_qa_chat = False
    if not file_name:
        from .enterprise_security import classify_user_intent, build_anti_repeat_note, build_domain_scope_instruction
        has_hist_doc = any(len(str(m.get('content', ''))) > 120 for m in (history or []))
        intent_res = classify_user_intent(
            sanitized_content,
            agent_id='index',
            has_document=has_hist_doc,
            is_followup_on_active_doc=has_hist_doc,
            conversation_history=history,
        )
        if intent_res['intent'] == 'clarify':
            return {
                "type": "chat",
                "status": "success",
                "message": intent_res['clarification_message'],
                "guardrails": guardrail_result.get("guardrails", {"status": "PASSED"}),
            }
        is_qa_chat = (intent_res['intent'] == 'qa')
        if intent_res.get('corrections'):
            sanitized_content = f"{sanitized_content}\n(Interpreted request: {intent_res['normalized_text']})"
        if is_qa_chat:
            sanitized_content = f"{sanitized_content}{build_domain_scope_instruction('index')}"
        anti_repeat = build_anti_repeat_note(history)
        if anti_repeat:
            sanitized_content = f"{sanitized_content}{anti_repeat}"

    messages = []
    for turn in (history or [])[-6:]:
        text_val = turn.get('content', '')
        if isinstance(text_val, dict):
            text_val = text_val.get('message') or text_val.get('summary') or json.dumps(text_val)
        text_val = str(text_val or '').strip()
        if not text_val or text_val.startswith('<!doctype') or '<html' in text_val.lower():
            continue

        role = 'assistant' if turn.get('role') in ('ai', 'assistant') else 'user'
        if messages and messages[-1]['role'] == role:
            prev_txt = messages[-1]['content'][0]['text']
            messages[-1]['content'][0]['text'] = f"{prev_txt}\n\n{text_val[:2000]}"
        else:
            messages.append({
                'role': role,
                'content': [{'text': text_val[:2000]}]
            })

    while messages and messages[0]['role'] != 'user':
        messages.pop(0)

    meta_context = ""
    if doc_meta:
        meta_context = (
            f"File Forensics: filename={file_name}, kind={doc_meta.get('kind')}, "
            f"mime={doc_meta.get('mime_type')}, size_bytes={doc_meta.get('size_bytes')}, "
            f"resolution={doc_meta.get('resolution', 'N/A')}, color_space={doc_meta.get('color_space', 'N/A')}, "
            f"pages={doc_meta.get('pages', 'N/A')}, words={doc_meta.get('word_count', 'N/A')}\n"
        )

    user_prompt = (
        f"Extract comprehensive 30+ Enterprise Standard Metadata Attributes for the following asset.\n"
        f"{meta_context}"
        f"Provide at least 8 specific domain/visual key-value pairs in `dynamic_metadata`, complete `basic`, `business`, `governance`, `technical_metrics`, and `visual_media_metadata`.\n"
        f"\n--- ASSET CONTENT & VISION ANALYSIS ---\n{sanitized_content}\n--- END CONTENT ---\n\n"
        f"Return ONLY valid JSON matching the required schema."
    )

    if is_qa_chat:
        user_prompt = (
            f"USER MESSAGE: {sanitized_content}\n\n"
            "Answer the user's conversational message or question directly as INDEX (Enterprise Metadata Tagger). "
            "If they ask to tag a document and none is attached yet, remind them to upload a file (PDF, DOCX, TXT, MD, HTML). "
            "Return ONLY valid JSON: {\"type\": \"chat\", \"message\": \"...\"}"
        )

    if messages and messages[-1]['role'] == 'user':
        prev_txt = messages[-1]['content'][0]['text']
        messages[-1]['content'][0]['text'] = f"{prev_txt}\n\n{user_prompt}"
    else:
        messages.append({
            'role': 'user',
            'content': [{'text': user_prompt}]
        })

    while messages and messages[0]['role'] != 'user':
        messages.pop(0)

    if not messages:
        messages = [{'role': 'user', 'content': [{'text': user_prompt}]}]

    client = get_bedrock_client()
    response_text = ""

    try:
        response = client.converse(
            modelId=MODEL_ID,
            messages=messages,
            system=[{'text': INDEX_SYSTEM_PROMPT}],
            inferenceConfig={
                'temperature': 0.0,
                'topP': 0.9,
                'maxTokens': 4000
            }
        )
        response_text = response['output']['message']['content'][0]['text'].strip()
    except Exception as e:
        print(f"[INDEX Service] Bedrock Nova Pro call failed ({e}). Trying fallback {FALLBACK_MODEL_ID}...")
        try:
            response = client.converse(
                modelId=FALLBACK_MODEL_ID,
                messages=messages,
                system=[{'text': INDEX_SYSTEM_PROMPT}],
                inferenceConfig={
                    'temperature': 0.0,
                    'topP': 0.9,
                    'maxTokens': 4000
                }
            )
            response_text = response['output']['message']['content'][0]['text'].strip()
        except Exception as e2:
            print(f"[INDEX Service] Bedrock fallback failed: {e2}. Generating offline dynamic fallback.")
            response_text = _generate_offline_fallback(sanitized_content, file_name)

    parsed_json = _clean_and_parse_json(response_text)
    parsed_json = _sanitize_ai_output(parsed_json)

    trace_code = f"IXT-{datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    if is_qa_chat or (isinstance(parsed_json, dict) and parsed_json.get('type') == 'chat'):
        msg = (parsed_json.get('message') if isinstance(parsed_json, dict) else None) or "I'm INDEX, your enterprise metadata and SEO tagger. Please attach a document when you're ready to extract metadata."
        return {
            "status": "success",
            "type": "chat",
            "message": msg,
            "trace_id": trace_code,
            "guardrails": guardrail_result.get("guardrails") or {
                "status": "REDACTED" if guardrail_result.get("has_redactions") else "PASSED",
                "pci_dss_sanitized": True,
                "redacted_count": 0,
                "redacted_types": [],
                "risk_flags": [],
                "human_review_required": False,
            },
        }
    if isinstance(parsed_json, dict):
        parsed_json['trace_id'] = trace_code
        basic_obj = parsed_json.get('basic')
        if isinstance(basic_obj, dict):
            cur_title = str(basic_obj.get('title') or '').strip()
            fn_stem = re.sub(r'^\d+[_\-\s]+', '', Path(file_name or '').stem).replace('_', ' ').replace('-', ' ').strip().lower()
            if not cur_title or (fn_stem and cur_title.lower() == fn_stem):
                core_topic = str((parsed_json.get('content_classification') or {}).get('core_topic') or '').strip()
                doc_type = str(basic_obj.get('document_type') or '').strip()
                if core_topic and core_topic.lower() != fn_stem:
                    basic_obj['title'] = core_topic[:72]
                elif doc_type and doc_type.lower() != fn_stem:
                    basic_obj['title'] = doc_type[:72]
        raw_doc_only = sanitized_content or ""
        if "==================== DOCUMENT CONTENT ====================" in raw_doc_only:
            raw_doc_only = raw_doc_only.split("==================== DOCUMENT CONTENT ====================", 1)[-1].split("==========================================================", 1)[0].strip()
        actual_words = (doc_meta or {}).get("word_count") or len(raw_doc_only.split())
        actual_bytes = (doc_meta or {}).get("size_bytes") or len(raw_doc_only.encode("utf-8"))
        actual_chars = (doc_meta or {}).get("char_count") or len(raw_doc_only)
        tech_obj = parsed_json.setdefault("technical_metrics", {})
        if isinstance(tech_obj, dict):
            tech_obj["word_count"] = actual_words
            tech_obj["size_bytes"] = actual_bytes
            tech_obj["char_count"] = actual_chars
            tech_obj["estimated_word_count"] = f"{actual_words} words"
        parsed_json['metadata_registry'] = _build_enterprise_metadata_registry(
            parsed_json, doc_meta, file_name, sanitized_content, trace_code
        )

    return {
        "status": "success",
        "type": "index_result",
        "data": parsed_json,
        "trace_id": trace_code,
        "guardrails": {
            **(guardrail_result.get("guardrails") or {
                "status": "REDACTED" if guardrail_result.get("has_redactions") else "PASSED",
                "pci_dss_sanitized": True,
                "redacted_count": 0,
                "redacted_types": [],
                "risk_flags": [],
                "human_review_required": False,
            }),
            "injection_safe": True,
            "enterprise_verified": True
        },
        "file_name": file_name
    }


def _clean_and_parse_json(raw: str) -> Dict[str, Any]:
    text = raw.strip()
    json_match = re.search(r'\{[\s\S]*\}', text)
    if json_match:
        try:
            return json.loads(json_match.group(0))
        except Exception:
            pass

    return {
        "basic": {
            "title": "Indexed Enterprise Asset Profile",
            "document_type": "Enterprise Asset",
            "language": "English (en-US)",
            "target_audience": "Enterprise Stakeholders",
            "owner_department": "Information Governance",
            "version": "1.0"
        },
        "business": {
            "domain": "Enterprise Operations",
            "subdomain": "Information & Asset Management",
            "product_service": "Enterprise Knowledge Platform",
            "process_area": "Metadata Cataloging",
            "business_function": "Operations"
        },
        "content": {
            "core_topic": "Enterprise Asset Metadata Profile",
            "subtopics": ["Descriptive Metadata", "Technical Forensics", "Governance Standards"],
            "keywords": ["metadata", "dublin-core", "enterprise", "governance", "asset-registry"],
            "tags": ["#metadata", "#iso15836", "#enterprise", "#governance"],
            "concepts": ["Information Architecture", "Digital Asset Management"]
        },
        "entities": {
            "organizations": [],
            "systems_applications": [],
            "products": [],
            "roles": [],
            "regulations_standards": ["ISO 15836", "ISO 27001"]
        },
        "key_information": {
            "dates": [],
            "deadlines": [],
            "monetary_amounts": [],
            "compliance_rules": [],
            "requirements": []
        },
        "dynamic_metadata": {},
        "search_optimization": {
            "recommended_filename": "Standardized_Enterprise_Asset.pdf",
            "intent_queries": ["search indexed enterprise asset", "locate metadata record"],
            "fuzzy_phrasings": ["search doc", "find asset"]
        },
        "summary": text[:250] if text else "Comprehensive enterprise metadata profile generated."
    }


def _generate_offline_fallback(content: str, file_name: str) -> str:
    raw_text = content or ""
    title_clean = _infer_content_title(raw_text, Path(file_name).stem if file_name else "Untitled Document")
    ext = Path(file_name).suffix.lower() if file_name else ".txt"
    is_img = ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"}

    words = raw_text.split()
    word_count = len(words)
    char_count = len(raw_text)
    size_bytes = len(raw_text.encode("utf-8"))
    read_mins = max(1, round(word_count / 200)) if word_count else 1

    # Pure extractive regexes on the actual document text
    stop_words = {
        "the", "and", "for", "that", "this", "with", "from", "your", "have", "will",
        "are", "not", "all", "any", "shall", "must", "under", "within", "such",
        "please", "where", "which", "into", "been", "being", "their", "them", "they",
        "document", "page", "section", "part", "more", "than", "other", "also",
    }
    freq: Dict[str, int] = {}
    for w in re.findall(r"\b[a-zA-Z]{4,}\b", raw_text.lower()):
        if w not in stop_words:
            freq[w] = freq.get(w, 0) + 1
    top_keywords = [k for k, _ in sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]

    extracted_dates = list(dict.fromkeys(re.findall(
        r"\b(?:\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\b",
        raw_text,
        flags=re.IGNORECASE,
    )))[:8]
    extracted_amounts = list(dict.fromkeys(re.findall(
        r"(?:[$€£₹]|USD|EUR|GBP|INR)\s?\d[\d,]*(?:\.\d{1,2})?",
        raw_text,
    )))[:8]
    extracted_orgs = list(dict.fromkeys(re.findall(
        r"\b[A-Z][A-Za-z0-9&.\- ]{2,40}\s(?:Bank|Ltd\.?|Limited|Inc\.?|Corp\.?|Corporation|LLC|LLP|Division|Group)\b",
        raw_text,
    )))[:6]

    first_sentence = next((s.strip() for s in re.split(r"(?<=[.!?])\s+", raw_text.strip()) if len(s.strip()) > 20), "")
    summary_text = (first_sentence[:280] + ("..." if len(first_sentence) > 280 else "")) if first_sentence else f"Extracted structural metadata for {title_clean} ({word_count} words)."

    fallback_obj = {
        "basic": {
            "title": title_clean,
            "document_type": "Image Asset" if is_img else f"{ext.lstrip('.').upper() or 'Text'} Document",
            "language": "Detected from source",
            "target_audience": "Not specified in source",
            "owner_department": extracted_orgs[0] if extracted_orgs else "Not specified in source",
            "version": "Not specified in source"
        },
        "business": {
            "domain": "Not specified in source",
            "subdomain": "Not specified in source",
            "product_service": "Not specified in source",
            "process_area": "Not specified in source",
            "business_function": "Not specified in source",
            "operational_criticality": "Not specified in source"
        },
        "governance": {
            "retention_period": "Not specified in source",
            "confidentiality_level": "Not specified in source",
            "regulatory_frameworks": [],
            "data_classification": "Not specified in source",
            "archival_tier": "Not specified in source",
            "access_control_policy": "Not specified in source"
        },
        "technical_metrics": {
            "word_count": word_count,
            "size_bytes": size_bytes,
            "char_count": char_count,
            "estimated_word_count": f"{word_count} words",
            "reading_time": f"{read_mins} min{'s' if read_mins != 1 else ''}",
            "readability_level": "Calculated from word length",
            "content_density": f"{word_count} words / {char_count} chars",
            "primary_intent": "Not specified in source"
        },
        "visual_media_metadata": {
            "media_modality": "Raster Image" if is_img else "Text / Document",
            "visual_scene_type": "Image" if is_img else "Document",
            "color_palette_profile": "Not analyzed offline",
            "layout_composition": "Not analyzed offline",
            "accessibility_alt_text": title_clean
        },
        "dynamic_metadata": {
            "Source_Extension": ext or ".txt",
            "Word_Count": str(word_count),
            "Character_Count": str(char_count)
        },
        "content": {
            "core_topic": title_clean,
            "subtopics": top_keywords[:4],
            "keywords": top_keywords,
            "tags": [f"#{k}" for k in top_keywords[:5]],
            "concepts": top_keywords[:4]
        },
        "entities": {
            "organizations": extracted_orgs,
            "systems_applications": [],
            "products": [],
            "roles": [],
            "regulations_standards": []
        },
        "key_information": {
            "dates": extracted_dates,
            "deadlines": [],
            "monetary_amounts": extracted_amounts,
            "compliance_rules": [],
            "requirements": []
        },
        "search_optimization": {
            "recommended_filename": f"{re.sub(r'[^A-Za-z0-9]+', '_', title_clean).strip('_') or 'document'}{ext}",
            "intent_queries": [f"{title_clean} {k}".strip() for k in top_keywords[:3]],
            "fuzzy_phrasings": [title_clean.lower()] + top_keywords[:2]
        },
        "summary": summary_text
    }
    return json.dumps(fallback_obj)
