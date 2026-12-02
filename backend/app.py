import os
import glob
import re
import base64
from typing import Optional, List
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

try:
    from backend.rag_pipeline import RAGPipeline, CHAPTER_NAMES, DEFAULT_TEACHER_SYSTEM_PROMPT
except ImportError:
    from rag_pipeline import RAGPipeline, CHAPTER_NAMES, DEFAULT_TEACHER_SYSTEM_PROMPT

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(BACKEND_DIR)
DATA_DIR = os.path.join(BACKEND_DIR, "data")
PDFS_DIR = os.path.join(DATA_DIR, "pdfs")
MASTER_DB_PATH = os.path.join(DATA_DIR, "structured_textbook_master.json")
FRONTEND_DIST_DIR = os.path.join(ROOT_DIR, "frontend", "dist")

app = FastAPI(title="Class 10 NCERT Science RAG Pipeline API", version="1.0.0")

# Enable CORS for all origins, including Chrome Private Network Access (PNA)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_private_network=True,
)

pipeline = RAGPipeline(master_db_path=MASTER_DB_PATH)


class RetrieveRequest(BaseModel):
    query: str
    top_k: int = 3
    context_window: int = 2


class ChatRequest(BaseModel):
    query: str
    top_k: int = 3
    context_window: int = 2
    chapter_filter: Optional[int] = None
    image_base64: Optional[str] = None
    image_mime_type: Optional[str] = "image/jpeg"


class BatchLocalIngestRequest(BaseModel):
    filenames: Optional[List[str]] = None
    ingest_all: bool = False


class PipelineTraceRequest(BaseModel):
    query: str
    system_prompt: Optional[str] = None
    top_k: int = 3
    context_window: int = 2


def find_local_chapter_files():
    """Detects existing textbook PDFs in backend/data/pdfs (plus legacy locations)."""
    candidates = (
        glob.glob(os.path.join(PDFS_DIR, "*.pdf"))
        + glob.glob(os.path.join(DATA_DIR, "*.pdf"))
        + glob.glob(os.path.join(ROOT_DIR, "*.pdf"))
    )
    seen = set()
    items = []
    for f in sorted(candidates):
        base = os.path.basename(f)
        if base in seen:
            continue
        seen.add(base)
        ch_num, title = pipeline.parse_chapter_info(f)
        items.append({
            "filename": base,
            "filepath": f,
            "chapter_number": ch_num,
            "chapter_title": title,
            "size_mb": round(os.path.getsize(f) / (1024 * 1024), 2)
        })
    return items


@app.get("/api/status")
def get_status(verify_gemini: bool = Query(False)):
    import datetime
    local_files = find_local_chapter_files()
    has_embeddings = pipeline.corpus_embeddings is not None
    embedding_dims = int(pipeline.corpus_embeddings.shape[1]) if has_embeddings else 384
    gemini_health = pipeline.check_gemini_connectivity(force=verify_gemini)

    # Count chunks per chapter
    chapter_counts = {}
    for c in pipeline.corpus:
        ch = c.get("chapter", 0)
        chapter_counts[ch] = chapter_counts.get(ch, 0) + 1

    total_chunks = len(pipeline.corpus)
    return {
        "status": "online",
        "backend_api": "Online",
        "total_chunks": total_chunks,
        "indexed": has_embeddings,
        "embedding_model": pipeline.embedding_model_name,
        "embedding_model_status": "Loaded" if pipeline._embedder is not None else "Ready",
        "dimensions": embedding_dims,
        "has_gemini_key": gemini_health["configured"],
        "gemini_configured": gemini_health["configured"],
        "gemini_connectivity": gemini_health["status"],
        "gemini_connectivity_detail": gemini_health["detail"],
        "llm_provider": "Google Gemini",
        "llm_model": pipeline.llm_model,
        "vector_db_type": "In-Memory Cosine Similarity Index",
        "vector_db_status": "Ready" if total_chunks > 0 else "Empty",
        "default_top_k": 3,
        "default_context_window": 2,
        "similarity_method": "Cosine Similarity",
        "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "chapter_counts": chapter_counts,
        "available_local_pdfs": local_files
    }


@app.post("/api/upload-pdf")
async def upload_pdf(
    file: Optional[UploadFile] = File(None),
    local_filename: Optional[str] = Form(None),
    chapter_number: Optional[int] = Form(None),
    chapter_title: Optional[str] = Form(None)
):
    """
    Ingests a single PDF either uploaded dynamically or chosen from existing local files.
    """
    try:
        if file is not None and file.filename:
            ch_num = chapter_number or pipeline.parse_chapter_info(file.filename)[0]
            title = chapter_title or pipeline.parse_chapter_info(file.filename)[1]
            content = await file.read()
            if not content:
                raise HTTPException(status_code=400, detail="Uploaded file is empty.")
            extraction_result = pipeline.extract_from_pdf(content, chapter_number=ch_num, chapter_title=title)
            source_name = file.filename
        elif local_filename:
            candidate_paths = [
                local_filename,
                os.path.join(PDFS_DIR, local_filename),
                os.path.join(DATA_DIR, local_filename),
                os.path.join(ROOT_DIR, local_filename),
            ]
            target_path = next((p for p in candidate_paths if os.path.exists(p)), None)
            if not target_path:
                raise HTTPException(status_code=404, detail=f"Local PDF file '{local_filename}' not found.")
            ch_num = chapter_number or pipeline.parse_chapter_info(target_path)[0]
            title = chapter_title or pipeline.parse_chapter_info(target_path)[1]
            extraction_result = pipeline.extract_from_pdf(target_path, chapter_number=ch_num, chapter_title=title)
            source_name = local_filename
        else:
            raise HTTPException(status_code=400, detail="Either a file or local_filename must be provided.")

        index_stats = pipeline.build_index()

        return {
            "success": True,
            "source_name": source_name,
            "chapter_number": ch_num,
            "chapter_title": title,
            "total_pages": extraction_result["total_pages"],
            "total_chunks_extracted": extraction_result["total_chunks_extracted"],
            "total_master_chunks": len(pipeline.corpus),
            "quality_report": extraction_result["quality_report"],
            "page_extractions": extraction_result["page_extractions"],
            "new_chunks_preview": extraction_result["chunks"][:15],
            "index_stats": index_stats
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to process PDF: {str(e)}")


@app.post("/api/upload-batch-pdfs")
async def upload_batch_pdfs(
    files: List[UploadFile] = File(...)
):
    """
    Ingests MULTIPLE uploaded PDF files simultaneously.
    Automatically parses each chapter number, extracts blocks, updates master DB,
    and updates the vector index.
    """
    if not files:
        raise HTTPException(status_code=400, detail="No files provided.")

    processed_chapters = []
    last_extraction_result = None

    for f in files:
        if not f.filename:
            continue
        ch_num, ch_title = pipeline.parse_chapter_info(f.filename)
        content = await f.read()
        if not content:
            continue

        res = pipeline.extract_from_pdf(content, chapter_number=ch_num, chapter_title=ch_title, save_db=False)
        last_extraction_result = res
        processed_chapters.append({
            "filename": f.filename,
            "chapter_number": ch_num,
            "chapter_title": ch_title,
            "pages": res["total_pages"],
            "chunks": res["total_chunks_extracted"]
        })

    # Save to disk and build index
    pipeline._save_master_db()
    index_stats = pipeline.build_index()

    return {
        "success": True,
        "processed_count": len(processed_chapters),
        "chapters": processed_chapters,
        "total_master_chunks": len(pipeline.corpus),
        "last_extraction": last_extraction_result,
        "index_stats": index_stats
    }


@app.post("/api/batch-local-ingest")
def batch_local_ingest(req: BatchLocalIngestRequest):
    """
    Batch ingests local chapter PDFs found on disk.
    If req.ingest_all is True, ingests all chapter files (e.g. Chapters 1 to 13).
    """
    local_files = find_local_chapter_files()
    targets = []

    if req.ingest_all:
        # Ingest all chapters with known numbers
        targets = [f["filepath"] for f in local_files if f.get("chapter_number")]
    elif req.filenames:
        targets = [f["filepath"] for f in local_files if f["filename"] in req.filenames]

    if not targets:
        raise HTTPException(status_code=400, detail="No matching local files to ingest.")

    processed = []
    last_res = None
    for filepath in sorted(targets):
        ch_num, ch_title = pipeline.parse_chapter_info(filepath)
        res = pipeline.extract_from_pdf(filepath, chapter_number=ch_num, chapter_title=ch_title, save_db=False)
        last_res = res
        processed.append({
            "filename": os.path.basename(filepath),
            "chapter_number": ch_num,
            "chapter_title": ch_title,
            "pages": res["total_pages"],
            "chunks": res["total_chunks_extracted"]
        })

    pipeline._save_master_db()
    index_stats = pipeline.build_index()

    return {
        "success": True,
        "processed_count": len(processed),
        "chapters": processed,
        "total_master_chunks": len(pipeline.corpus),
        "last_extraction": last_res,
        "index_stats": index_stats
    }


@app.post("/api/build-index")
def trigger_index_build():
    if not pipeline.corpus:
        raise HTTPException(status_code=400, detail="Master corpus is empty. Ingest at least one chapter PDF first.")
    stats = pipeline.build_index()
    return stats


@app.get("/api/chunks")
def get_chunks(
    chapter: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0)
):
    """Allows exploring stored chunks with filtering and pagination."""
    items = pipeline.corpus

    if chapter is not None:
        items = [c for c in items if c.get("chapter") == chapter]

    if search:
        search_lower = search.lower()
        items = [c for c in items if search_lower in c.get("text", "").lower() or search_lower in c.get("chunk_id", "").lower()]

    total_matched = len(items)
    paginated = items[offset: offset + limit]

    return {
        "total": total_matched,
        "offset": offset,
        "limit": limit,
        "chunks": paginated
    }


@app.post("/api/retrieve")
def search_textbook(req: RetrieveRequest):
    """
    Retrieves chunks with cosine similarity scores and sliding window expansion.
    """
    if not pipeline.corpus:
        raise HTTPException(status_code=400, detail="No chunks in corpus. Please ingest a chapter first.")

    try:
        result = pipeline.retrieve(query=req.query, top_k=req.top_k, context_window=req.context_window)
        return {
            "success": True,
            "data": result
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/chat")
def chat_with_tutor(req: ChatRequest):
    """
    Runs the full RAG pipeline:
    1. Retrieval via SentenceTransformers + sliding window
    2. Context construction
    3. LLM generation with Gemini science teacher prompt (supports optional base64 image)
    """
    if not pipeline.corpus:
        raise HTTPException(status_code=400, detail="No textbook chunks found. Please ingest a chapter first.")

    try:
        retrieval_res = pipeline.retrieve(query=req.query, top_k=req.top_k, context_window=req.context_window)
        context_text = retrieval_res["expanded_context"]

        images_payload = None
        if req.image_base64:
            try:
                raw_bytes = base64.b64decode(req.image_base64)
                images_payload = [{"data": raw_bytes, "mime_type": req.image_mime_type or "image/jpeg"}]
            except Exception as e:
                print(f"Failed to decode image_base64: {e}")

        llm_res = pipeline.generate_answer(query=req.query, context_text=context_text, images=images_payload)

        return {
            "query": req.query,
            "retrieval": retrieval_res,
            "context_passed_to_llm": context_text,
            "llm": llm_res
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/chat-image")
async def chat_with_image(
    file: UploadFile = File(...),
    query: Optional[str] = Form(""),
    chapter_filter: Optional[int] = Form(None),
    top_k: int = Form(3),
    context_window: int = Form(2)
):
    """
    Multimodal Chat endpoint:
    Accepts an uploaded image file (diagram, formula, apparatus, textbook question)
    plus student's question and optional chapter filter, retrieves relevant textbook context,
    and runs Gemini multimodal analysis.
    """
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="No image file provided.")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    ext = os.path.splitext(file.filename)[1].lower()
    allowed_exts = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
    if ext and ext not in allowed_exts:
        raise HTTPException(status_code=400, detail=f"Unsupported image type '{ext}'. Please upload JPG, PNG, WEBP, or GIF.")

    mime = file.content_type
    if not mime or mime == "application/octet-stream":
        ext_to_mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif"}
        mime = ext_to_mime.get(ext, "image/jpeg")

    clean_query = (query or "").strip()
    effective_query = clean_query or "Please analyze this textbook diagram/question and explain the key science concepts step by step."

    retrieval_res = {"top_results": [], "expanded_context": ""}
    context_text = ""
    if pipeline.corpus:
        try:
            retrieval_res = pipeline.retrieve(query=effective_query, top_k=top_k, context_window=context_window)
            context_text = retrieval_res.get("expanded_context", "")
        except Exception as e:
            print(f"Retrieval warning: {e}")

    images_payload = [{"data": content, "mime_type": mime}]
    llm_res = pipeline.generate_answer(
        query=effective_query,
        context_text=context_text,
        images=images_payload
    )

    return {
        "query": clean_query,
        "retrieval": retrieval_res,
        "context_passed_to_llm": context_text,
        "llm": llm_res,
        "image": {
            "filename": file.filename,
            "content_type": mime,
            "size_bytes": len(content)
        }
    }


# ==============================================================================
# RAG PIPELINE DEMO & INSPECTOR ENDPOINTS
# ==============================================================================

def _resolve_local_pdf_path(local_filename: str) -> Optional[str]:
    candidate_paths = [
        local_filename,
        os.path.join(PDFS_DIR, local_filename),
        os.path.join(DATA_DIR, local_filename),
        os.path.join(ROOT_DIR, local_filename),
    ]
    return next((p for p in candidate_paths if os.path.exists(p)), None)


@app.post("/api/pipeline/extract-preview")
async def pipeline_extract_preview(
    file: Optional[UploadFile] = File(None),
    local_filename: Optional[str] = Form(None),
    chapter_number: Optional[int] = Form(None),
    chapter_title: Optional[str] = Form(None),
    commit: bool = Form(False)
):
    """
    Extracts text page-by-page from an uploaded or existing local PDF.
    Returns raw extracted text, cleaned text, page count, and character stats.
    If commit=True, also commits chunks to the vector store and rebuilds the index.
    """
    try:
        if file is not None and file.filename:
            ch_num = chapter_number or pipeline.parse_chapter_info(file.filename)[0]
            title = chapter_title or pipeline.parse_chapter_info(file.filename)[1]
            content = await file.read()
            if not content:
                raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
            source_name = file.filename
            source_input = content
        elif local_filename:
            target_path = _resolve_local_pdf_path(local_filename)
            if not target_path:
                raise HTTPException(status_code=404, detail=f"Local PDF '{local_filename}' not found.")
            ch_num = chapter_number or pipeline.parse_chapter_info(target_path)[0]
            title = chapter_title or pipeline.parse_chapter_info(target_path)[1]
            source_name = os.path.basename(target_path)
            source_input = target_path
        else:
            raise HTTPException(status_code=400, detail="Provide either an uploaded PDF file or a local_filename.")

        if commit:
            extraction = pipeline.extract_from_pdf(source_input, chapter_number=ch_num, chapter_title=title, save_db=True)
            index_stats = pipeline.build_index()
        else:
            extraction = pipeline.preview_pdf_extraction(source_input, chapter_number=ch_num, chapter_title=title)
            index_stats = None

        return {
            "success": True,
            "committed": commit,
            "source_name": source_name,
            "chapter_number": extraction["chapter_number"],
            "chapter_title": extraction["chapter_title"],
            "total_pages": extraction["total_pages"],
            "total_chunks_extracted": extraction["total_chunks_extracted"],
            "total_raw_chars": extraction["total_raw_chars"],
            "total_cleaned_chars": extraction["total_cleaned_chars"],
            "total_master_chunks": len(pipeline.corpus),
            "page_extractions": extraction["page_extractions"],
            "quality_report": extraction["quality_report"],
            "chunks_preview": extraction["chunks"][:25],
            "index_stats": index_stats
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"PDF extraction failed: {str(e)}")


@app.get("/api/pipeline/chunks")
def pipeline_get_chunks(
    chapter: Optional[int] = Query(None),
    search: Optional[str] = Query(None),
    limit: int = Query(25, ge=1, le=200),
    offset: int = Query(0, ge=0),
    ensure_vectors: bool = Query(True)
):
    """
    Queries the live vector store and returns paginated chunks with real metadata,
    character/token counts, and actual embedding vector previews + dimensions.
    """
    if ensure_vectors and pipeline.corpus and pipeline.corpus_embeddings is None:
        pipeline.ensure_index_ready()

    has_vectors = pipeline.corpus_embeddings is not None
    dims = int(pipeline.corpus_embeddings.shape[1]) if has_vectors else 384

    # Real corpus-wide stats
    char_lengths = [len(c.get("text", "")) for c in pipeline.corpus]
    chapter_counts = {}
    for c in pipeline.corpus:
        ch = c.get("chapter", 0)
        chapter_counts[ch] = chapter_counts.get(ch, 0) + 1

    # Filter while preserving original corpus index so we can slice exact vector embeddings
    indexed_items = []
    search_lower = search.strip().lower() if search else None
    for idx, c in enumerate(pipeline.corpus):
        if chapter is not None and c.get("chapter") != chapter:
            continue
        if search_lower:
            text_l = c.get("text", "").lower()
            id_l = c.get("chunk_id", "").lower()
            title_l = c.get("chapter_title", "").lower()
            if search_lower not in text_l and search_lower not in id_l and search_lower not in title_l:
                continue
        indexed_items.append((idx, c))

    total_matched = len(indexed_items)
    page_slice = indexed_items[offset: offset + limit]

    enriched_chunks = []
    for orig_idx, chunk in page_slice:
        text = chunk.get("text", "")
        vector_preview = []
        vector_norm = None
        if has_vectors and orig_idx < len(pipeline.corpus_embeddings):
            vec = pipeline.corpus_embeddings[orig_idx].cpu().numpy()
            vector_preview = [round(float(v), 5) for v in vec[:10]]
            vector_norm = round(float((vec ** 2).sum() ** 0.5), 4)

        enriched_chunks.append({
            "corpus_index": orig_idx,
            "chunk_id": chunk.get("chunk_id"),
            "chapter": chunk.get("chapter"),
            "chapter_title": chunk.get("chapter_title", f"Chapter {chunk.get('chapter', 1)}"),
            "page": chunk.get("page"),
            "block_id": chunk.get("block_id"),
            "text": text,
            "char_count": len(text),
            "token_count": len(text.split()),
            "embedding_dimensions": dims,
            "embedding_preview": vector_preview,
            "vector_norm": vector_norm
        })

    return {
        "total_stored_chunks": len(pipeline.corpus),
        "total_matched": total_matched,
        "offset": offset,
        "limit": limit,
        "vector_store": {
            "type": "In-Memory Cosine Similarity Index",
            "embedding_model": pipeline.embedding_model_name,
            "dimensions": dims,
            "indexed": has_vectors,
            "chunking_strategy": "PyMuPDF Layout Blocks (Drop-shadow deduplication)",
            "overlap": "0 chars (Adjacent chunks linked via ±2 sliding window)",
            "min_chunk_chars": min(char_lengths) if char_lengths else 0,
            "avg_chunk_chars": round(sum(char_lengths) / len(char_lengths)) if char_lengths else 0,
            "max_chunk_chars": max(char_lengths) if char_lengths else 0,
            "chapter_counts": chapter_counts
        },
        "default_system_prompt": DEFAULT_TEACHER_SYSTEM_PROMPT,
        "chunks": enriched_chunks
    }


@app.post("/api/pipeline/trace")
def pipeline_trace(req: PipelineTraceRequest):
    """
    Runs real embedding + cosine similarity search against the vector store,
    builds the exact prompt for gemini-3.5-flash-lite using either the default or custom system_prompt,
    executes the LLM call, and returns full under-the-hood trace telemetry.
    """
    if not req.query or not req.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty.")
    if not pipeline.corpus:
        raise HTTPException(status_code=400, detail="Vector store is empty. Please ingest a PDF first.")

    import time
    t0 = time.time()
    try:
        t_ret0 = time.time()
        retrieval_res = pipeline.retrieve(
            query=req.query.strip(),
            top_k=req.top_k,
            context_window=req.context_window
        )
        retrieval_ms = round((time.time() - t_ret0) * 1000, 1)

        context_text = retrieval_res["expanded_context"]
        system_prompt_used = (req.system_prompt or "").strip() or DEFAULT_TEACHER_SYSTEM_PROMPT

        t_llm0 = time.time()
        llm_res = pipeline.generate_answer(
            query=req.query.strip(),
            context_text=context_text,
            system_prompt=system_prompt_used
        )
        llm_ms = round((time.time() - t_llm0) * 1000, 1)
        total_ms = round((time.time() - t0) * 1000, 1)

        top_results = retrieval_res.get("top_results", [])
        scores = [r["score"] for r in top_results]
        max_score = max(scores) if scores else 0.0
        avg_score = round(sum(scores) / len(scores), 4) if scores else 0.0

        if max_score >= 0.45:
            grounding_mode = "NCERT Textbook Grounded"
        elif max_score >= 0.25:
            grounding_mode = "Hybrid (NCERT + Supplementary Science)"
        else:
            grounding_mode = "Supplementary Outside Knowledge"

        retrieved_chapters = sorted({r["chapter"] for r in top_results if r.get("chapter") is not None})

        return {
            "success": True,
            "query": req.query.strip(),
            "model": llm_res.get("model") or pipeline.llm_model,
            "default_system_prompt": DEFAULT_TEACHER_SYSTEM_PROMPT,
            "system_prompt_used": system_prompt_used,
            "injected_context": context_text,
            "full_prompt": llm_res.get("prompt", ""),
            "retrieval": retrieval_res,
            "llm": llm_res,
            "grounding_analysis": {
                "mode": grounding_mode,
                "max_similarity_score": round(max_score, 4),
                "avg_similarity_score": avg_score,
                "retrieved_chapters": retrieved_chapters,
                "top_k": req.top_k,
                "context_window": req.context_window
            },
            "timings_ms": {
                "retrieval_ms": retrieval_ms,
                "llm_ms": llm_ms,
                "total_ms": total_ms
            }
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pipeline trace failed: {str(e)}")


# Serve React production build from frontend/dist (mounted at root AFTER all /api routes)
if os.path.exists(FRONTEND_DIST_DIR):
    app.mount("/", StaticFiles(directory=FRONTEND_DIST_DIR, html=True), name="frontend")
else:
    @app.get("/")
    def serve_missing_build():
        return {"message": "Frontend build not found. Run 'npm run build' in frontend/ or use 'npm run dev'."}
