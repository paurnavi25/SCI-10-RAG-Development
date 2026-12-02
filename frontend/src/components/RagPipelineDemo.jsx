import { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft, FileText, Database, Sliders, SplitSquareHorizontal,
  Upload, Search, Send, Loader2, CheckCircle2, AlertTriangle,
  Sparkles, RotateCcw, ChevronLeft, ChevronRight, ChevronDown, ChevronUp,
  Layers, Cpu, Clock, BookOpen, Compass
} from 'lucide-react';
import { api } from '../api';
import { useApp } from '../context/AppContext';

const TABS = [
  { id: 'extract',   label: '1. PDF Ingestion & Extraction',         icon: FileText },
  { id: 'vector',    label: '2. RAG Vector Store Inspector',         icon: Database },
  { id: 'tuner',     label: '3. Retrieval & Teacher Prompt Tuner',   icon: Sliders },
  { id: 'split',     label: '4. Live Split-Screen Demo',             icon: SplitSquareHorizontal },
];

const DEFAULT_TEACHER_SYSTEM_PROMPT = `You are a warm, encouraging, and highly effective science teacher teaching Class 10 NCERT Science.

YOUR CORE TEACHING PRINCIPLES:
1. Clear & Engaging Explanations: Make the student truly understand concepts using intuitive step-by-step logic and everyday analogies.
2. Ground in the Textbook: Whenever the student's question relates to topics covered in the Class 10 textbook, base your core answer on the textbook context provided below.
3. Encourage Curiosity Beyond the Book: If the student asks about something outside or beyond the textbook (e.g. advanced physics, astronomy, black holes, human anatomy nuances, or modern technology), DO NOT refuse to answer! Welcome their curiosity, explain it simply in age-appropriate terms, and gently link it back to fundamental science concepts from the textbook where helpful.
4. Welcoming Teacher Tone: Keep your tone friendly, supportive, and engaging.`;

export default function RagPipelineDemo({ onBack }) {
  const { status, refreshStatus } = useApp();
  const [activeTab, setActiveTab] = useState('extract');

  // Shared default system prompt loaded from backend (pre-filled with exact default so it is never blank)
  const [defaultPrompt, setDefaultPrompt] = useState(DEFAULT_TEACHER_SYSTEM_PROMPT);
  const [customPrompt, setCustomPrompt] = useState(DEFAULT_TEACHER_SYSTEM_PROMPT);

  useEffect(() => {
    api.pipelineChunks({ limit: 1, offset: 0, ensure_vectors: false })
      .then(res => {
        if (res.default_system_prompt) {
          setDefaultPrompt(res.default_system_prompt);
          setCustomPrompt(prev => (!prev || prev === DEFAULT_TEACHER_SYSTEM_PROMPT ? res.default_system_prompt : prev));
        }
      })
      .catch(() => {});
  }, []);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="btn-secondary text-xs inline-flex items-center gap-1.5 !py-1.5 !px-3"
            >
              <ArrowLeft size={14} />
              ← Back to Settings
            </button>
            <span className="badge badge-sage text-[11px] font-semibold">Live Backend Inspector</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-forest dark:text-[#F1F3EE] font-heading pt-1">
            RAG Pipeline Demo & Inspector
          </h2>
          <p className="text-xs text-warm-grey dark:text-[#8E9B90]">
            Real-time inspection of PDF extraction, vector store embeddings, cosine similarity retrieval, and{' '}
            <span className="font-mono text-forest dark:text-[#9BB99A]">{status?.llm_model || 'gemini-3.5-flash-lite'}</span>{' '}
            prompt execution.
          </p>
        </div>
      </div>

      {/* 4-Tab Bar */}
      <div className="flex flex-wrap gap-2 border-b border-cream-400 dark:border-[#3B473E] pb-3">
        {TABS.map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                active
                  ? 'bg-forest dark:bg-[#9BB99A] text-cream-100 dark:text-[#171C19] shadow-sm'
                  : 'bg-cream-100 dark:bg-[#252F29] text-warm-grey dark:text-[#8E9B90] border border-cream-400 dark:border-[#3B473E] hover:text-forest dark:hover:text-[#F1F3EE]'
              }`}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab === 'extract' && (
        <TabPdfExtraction
          availablePdfs={status?.available_local_pdfs || []}
          onCommitted={refreshStatus}
        />
      )}
      {activeTab === 'vector' && (
        <TabVectorStoreInspector />
      )}
      {activeTab === 'tuner' && (
        <TabRetrievalPromptTuner
          defaultPrompt={defaultPrompt}
          customPrompt={customPrompt}
          setCustomPrompt={setCustomPrompt}
        />
      )}
      {activeTab === 'split' && (
        <TabLiveSplitDemo
          systemPrompt={customPrompt || defaultPrompt}
          modelName={status?.llm_model || 'gemini-3.5-flash-lite'}
        />
      )}
    </div>
  );
}

/* ============================================================================
   TAB 1: PDF INGESTION & EXTRACTION
============================================================================ */
function TabPdfExtraction({ availablePdfs, onCommitted }) {
  const [selectedLocal, setSelectedLocal] = useState('');
  const [uploadedFile, setUploadedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [viewMode, setViewMode] = useState('split'); // 'raw' | 'cleaned' | 'split'

  useEffect(() => {
    if (!selectedLocal && availablePdfs.length > 0) {
      setSelectedLocal(availablePdfs[0].filename);
    }
  }, [availablePdfs, selectedLocal]);

  const runExtraction = async (commit = false) => {
    if (!uploadedFile && !selectedLocal) {
      setError('Please upload a PDF file or select an existing textbook PDF.');
      return;
    }
    setError('');
    commit ? setCommitting(true) : setLoading(true);
    try {
      const fd = new FormData();
      if (uploadedFile) {
        fd.append('file', uploadedFile);
      } else {
        fd.append('local_filename', selectedLocal);
      }
      fd.append('commit', commit ? 'true' : 'false');

      const res = await api.pipelineExtractPreview(fd);
      setResult(res);
      setSelectedPageIdx(0);
      if (commit && onCommitted) {
        await onCommitted(false);
      }
    } catch (e) {
      setError(e.message || 'Failed to extract PDF.');
    } finally {
      setLoading(false);
      setCommitting(false);
    }
  };

  const pages = result?.page_extractions || [];
  const activePage = pages[selectedPageIdx] || null;

  return (
    <div className="space-y-4">
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-forest dark:text-[#F1F3EE] font-heading">
              PDF Page-by-Page Text Extraction & Ingestion
            </h3>
            <p className="text-xs text-warm-grey dark:text-[#8E9B90]">
              Inspect raw PyMuPDF extraction vs. cleaned, deduplicated blocks before committing to the vector store.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Upload PDF */}
          <div className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] space-y-2">
            <label className="block text-xs font-semibold text-forest dark:text-[#F1F3EE]">
              Option A: Upload a PDF File
            </label>
            <div className="flex items-center gap-2">
              <label className="btn-secondary text-xs cursor-pointer inline-flex items-center gap-1.5">
                <Upload size={13} />
                Choose PDF
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setUploadedFile(f);
                    }
                  }}
                />
              </label>
              <span className="text-xs text-warm-grey dark:text-[#8E9B90] truncate">
                {uploadedFile ? uploadedFile.name : 'No file selected'}
              </span>
              {uploadedFile && (
                <button
                  type="button"
                  onClick={() => setUploadedFile(null)}
                  className="text-[11px] text-red-600 hover:underline ml-auto"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Select Existing Local PDF */}
          <div className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] space-y-2">
            <label className="block text-xs font-semibold text-forest dark:text-[#F1F3EE]">
              Option B: Select Existing Ingested Textbook PDF
            </label>
            <select
              value={selectedLocal}
              disabled={Boolean(uploadedFile)}
              onChange={e => setSelectedLocal(e.target.value)}
              className="input-field w-full text-xs disabled:opacity-50"
            >
              {availablePdfs.length === 0 && <option value="">No local PDFs found</option>}
              {availablePdfs.map(pdf => (
                <option key={pdf.filename} value={pdf.filename}>
                  Ch.{pdf.chapter_number}: {pdf.chapter_title} ({pdf.filename}, {pdf.size_mb} MB)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => runExtraction(false)}
            disabled={loading || committing}
            className="btn-primary text-xs inline-flex items-center gap-1.5"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
            {loading ? 'Extracting Pages...' : 'Extract & Preview Pages'}
          </button>

          {result && (
            <button
              type="button"
              onClick={() => runExtraction(true)}
              disabled={loading || committing}
              className="btn-secondary text-xs inline-flex items-center gap-1.5 border-sage/60"
            >
              {committing ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
              {committing ? 'Committing & Re-indexing...' : 'Commit & Re-Index into Vector Store'}
            </button>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle size={14} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Extraction Results */}
      {result && (
        <div className="space-y-4">
          {/* Stats Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <StatCard label="Source" value={result.source_name} sub={`Chapter ${result.chapter_number}`} />
            <StatCard label="Pages Extracted" value={result.total_pages} sub="PyMuPDF pages" />
            <StatCard label="Chunks Created" value={result.total_chunks_extracted} sub={result.committed ? 'Committed to DB' : 'Preview only'} />
            <StatCard label="Raw Characters" value={result.total_raw_chars?.toLocaleString()} sub="Unfiltered PDF text" />
            <StatCard label="Cleaned Characters" value={result.total_cleaned_chars?.toLocaleString()} sub="Deduplicated blocks" />
          </div>

          {result.committed && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 size={14} />
              <span>
                Committed Chapter {result.chapter_number} ({result.total_chunks_extracted} chunks) and rebuilt vector index. Total stored chunks: {result.total_master_chunks?.toLocaleString()}.
              </span>
            </div>
          )}

          {/* Page-by-Page Inspector */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-forest dark:text-[#F1F3EE]">Inspect Page:</span>
                <select
                  value={selectedPageIdx}
                  onChange={e => setSelectedPageIdx(Number(e.target.value))}
                  className="input-field text-xs py-1 px-2.5"
                >
                  {pages.map((p, idx) => (
                    <option key={p.page} value={idx}>
                      Page {p.page} ({p.chunks_count} chunks · {p.status})
                    </option>
                  ))}
                </select>
                {activePage && (
                  <span className={`badge text-[10px] ${
                    activePage.status === 'PASS' ? 'badge-green' : activePage.status === 'WARNING' ? 'badge-amber' : 'badge-red'
                  }`}>
                    {activePage.status}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 bg-cream-200 dark:bg-[#1E2520] p-1 rounded-lg border border-cream-400 dark:border-[#3B473E] text-[11px]">
                {['split', 'raw', 'cleaned'].map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`px-2.5 py-1 rounded-md font-medium capitalize transition-colors ${
                      viewMode === m
                        ? 'bg-forest dark:bg-[#9BB99A] text-cream-100 dark:text-[#171C19]'
                        : 'text-warm-grey dark:text-[#8E9B90] hover:text-forest dark:hover:text-[#F1F3EE]'
                    }`}
                  >
                    {m === 'split' ? 'Side-by-Side' : m === 'raw' ? 'Raw Text' : 'Cleaned Text'}
                  </button>
                ))}
              </div>
            </div>

            {activePage && (
              <>
                <div className="flex flex-wrap gap-4 text-[11px] text-warm-grey dark:text-[#8E9B90]">
                  <span>Raw Chars: <strong className="text-forest dark:text-[#F1F3EE]">{activePage.char_count}</strong></span>
                  <span>Cleaned Chars: <strong className="text-forest dark:text-[#F1F3EE]">{activePage.cleaned_char_count}</strong></span>
                  <span>Chunks Extracted: <strong className="text-forest dark:text-[#F1F3EE]">{activePage.chunks_count}</strong></span>
                  <span>Embedded Images: <strong className="text-forest dark:text-[#F1F3EE]">{activePage.images_found}</strong></span>
                </div>

                <div className={`grid gap-4 ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
                  {(viewMode === 'split' || viewMode === 'raw') && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-warm-grey dark:text-[#8E9B90]">
                        Raw Extracted Text (Page {activePage.page})
                      </p>
                      <pre className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-xs font-mono text-forest dark:text-[#E2E8E0] whitespace-pre-wrap max-h-96 overflow-y-auto scrollbar-thin leading-relaxed">
                        {activePage.raw_text || '(Empty page)'}
                      </pre>
                    </div>
                  )}
                  {(viewMode === 'split' || viewMode === 'cleaned') && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-sage-dark dark:text-[#9BB99A]">
                        Cleaned & Deduplicated Text (Page {activePage.page})
                      </p>
                      <pre className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-xs font-mono text-forest dark:text-[#E2E8E0] whitespace-pre-wrap max-h-96 overflow-y-auto scrollbar-thin leading-relaxed">
                        {activePage.cleaned_text || '(No text blocks retained after cleaning)'}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   TAB 2: RAG VECTOR STORE INSPECTOR
============================================================================ */
function TabVectorStoreInspector() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [chapter, setChapter] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const fetchChunks = useCallback(async (opts = {}) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.pipelineChunks({
        search: opts.search !== undefined ? opts.search : search,
        chapter: opts.chapter !== undefined ? opts.chapter : chapter,
        offset: opts.offset !== undefined ? opts.offset : offset,
        limit,
        ensure_vectors: true,
      });
      setData(res);
    } catch (e) {
      setError(e.message || 'Failed to query vector store.');
    } finally {
      setLoading(false);
    }
  }, [search, chapter, offset]);

  useEffect(() => {
    fetchChunks();
  }, [chapter, offset]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setOffset(0);
    fetchChunks({ offset: 0, search });
  };

  const vs = data?.vector_store;
  const chunks = data?.chunks || [];
  const totalMatched = data?.total_matched ?? 0;
  const chapters = vs?.chapter_counts ? Object.keys(vs.chapter_counts).map(Number).sort((a, b) => a - b) : [];

  return (
    <div className="space-y-4">
      {/* Live Vector Store Stats */}
      {vs && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard
            label="Total Stored Chunks"
            value={data.total_stored_chunks?.toLocaleString()}
            sub={vs.indexed ? 'Vector index ready' : 'Not indexed'}
          />
          <StatCard
            label="Embedding Model"
            value={vs.embedding_model}
            sub={`${vs.dimensions} dimensions`}
          />
          <StatCard
            label="Chunk Size (Chars)"
            value={`Avg ${vs.avg_chunk_chars}`}
            sub={`Min ${vs.min_chunk_chars} · Max ${vs.max_chunk_chars}`}
          />
          <StatCard
            label="Chunking & Overlap"
            value="Layout Blocks"
            sub={vs.overlap}
          />
        </div>
      )}

      {/* Search & Filter */}
      <div className="card p-4 space-y-3">
        <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-warm-grey" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search stored chunks by keyword, formula, or chunk ID..."
              className="input-field w-full pl-9 text-xs"
            />
          </div>
          <select
            value={chapter}
            onChange={e => { setChapter(e.target.value); setOffset(0); }}
            className="input-field text-xs py-2 px-3"
          >
            <option value="">All Chapters ({data?.total_stored_chunks ?? 0})</option>
            {chapters.map(ch => (
              <option key={ch} value={ch}>
                Chapter {ch} ({vs.chapter_counts[ch]} chunks)
              </option>
            ))}
          </select>
          <button type="submit" className="btn-primary text-xs px-4 py-2">
            Search
          </button>
        </form>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Pagination Header */}
        <div className="flex items-center justify-between text-xs text-warm-grey dark:text-[#8E9B90]">
          <span>
            Showing {totalMatched === 0 ? 0 : offset + 1}–{Math.min(offset + limit, totalMatched)} of{' '}
            <strong className="text-forest dark:text-[#F1F3EE]">{totalMatched.toLocaleString()}</strong> matching chunks
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              className="btn-secondary !py-1 !px-2.5 text-xs disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ChevronLeft size={13} /> Prev
            </button>
            <button
              type="button"
              disabled={offset + limit >= totalMatched || loading}
              onClick={() => setOffset(offset + limit)}
              className="btn-secondary !py-1 !px-2.5 text-xs disabled:opacity-40 inline-flex items-center gap-1"
            >
              Next <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>

      {/* Chunk List */}
      {loading ? (
        <div className="card p-8 flex items-center justify-center gap-2 text-xs text-warm-grey">
          <Loader2 size={16} className="animate-spin text-sage" />
          <span>Querying live vector store & embeddings...</span>
        </div>
      ) : chunks.length === 0 ? (
        <div className="card p-8 text-center text-xs text-warm-grey">
          No chunks matched your filter.
        </div>
      ) : (
        <div className="space-y-3">
          {chunks.map(chunk => (
            <div key={chunk.chunk_id} className="card p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-forest/10 dark:bg-[#9BB99A]/15 text-forest dark:text-[#9BB99A]">
                    {chunk.chunk_id}
                  </span>
                  <span className="text-xs font-semibold text-forest dark:text-[#F1F3EE]">
                    Ch.{chunk.chapter}: {chunk.chapter_title}
                  </span>
                  <span className="badge badge-sage text-[10px]">Page {chunk.page}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-warm-grey dark:text-[#8E9B90] font-mono">
                  <span>{chunk.char_count} chars</span>
                  <span>{chunk.token_count} tokens</span>
                  <span>{chunk.embedding_dimensions}d vector</span>
                </div>
              </div>

              <p className="text-xs sm:text-[13px] text-forest/90 dark:text-[#E2E8E0] whitespace-pre-wrap leading-relaxed bg-cream-200/50 dark:bg-[#1E2520] p-3 rounded-xl border border-cream-300 dark:border-[#303B33]">
                {chunk.text}
              </p>

              {chunk.embedding_preview?.length > 0 && (
                <div className="text-[11px] font-mono text-warm-grey dark:text-[#8E9B90] flex flex-wrap items-center gap-2">
                  <Cpu size={12} className="text-sage-dark dark:text-[#9BB99A]" />
                  <span>Vector[0..9]:</span>
                  <span className="truncate max-w-full">
                    [{chunk.embedding_preview.join(', ')}, ...]
                  </span>
                  {chunk.vector_norm != null && (
                    <span className="ml-auto">L2 Norm: {chunk.vector_norm}</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   TAB 3: RETRIEVAL & TEACHER PROMPT TUNER
============================================================================ */
function TabRetrievalPromptTuner({ defaultPrompt, customPrompt, setCustomPrompt }) {
  const [query, setQuery] = useState('Why does magnesium ribbon burn with a dazzling white flame?');
  const [topK, setTopK] = useState(3);
  const [contextWindow, setContextWindow] = useState(2);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [trace, setTrace] = useState(null);
  const [showFullPrompt, setShowFullPrompt] = useState(true);

  const runTrace = async (e) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;
    setRunning(true);
    setError('');
    try {
      const res = await api.pipelineTrace({
        query: query.trim(),
        system_prompt: customPrompt,
        top_k: topK,
        context_window: contextWindow,
      });
      setTrace(res);
    } catch (err) {
      setError(err.message || 'Failed to execute trace.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={runTrace} className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-forest dark:text-[#F1F3EE] font-heading">
              Test Retrieval & Live System Prompt
            </h3>
            <p className="text-xs text-warm-grey dark:text-[#8E9B90]">
              Edit the Class 10 Teacher System Prompt, run cosine similarity search, and inspect the exact prompt sent to Gemini.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-warm-grey dark:text-[#8E9B90]">
              Top-K
              <select
                value={topK}
                onChange={e => setTopK(Number(e.target.value))}
                className="input-field py-1 px-2 text-xs"
              >
                {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-warm-grey dark:text-[#8E9B90]">
              Window
              <select
                value={contextWindow}
                onChange={e => setContextWindow(Number(e.target.value))}
                className="input-field py-1 px-2 text-xs"
              >
                {[0, 1, 2, 3].map(n => <option key={n} value={n}>±{n}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-forest dark:text-[#F1F3EE]">
            Student Query
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Enter any Class 10 science question or curiosity question..."
              className="input-field flex-1 text-xs sm:text-sm"
            />
            <button
              type="submit"
              disabled={running || !query.trim()}
              className="btn-primary text-xs inline-flex items-center gap-1.5 px-4"
            >
              {running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {running ? 'Running Trace...' : 'Run Trace'}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-forest dark:text-[#F1F3EE]">
              Teacher System Prompt (Live Editable)
            </label>
            <button
              type="button"
              onClick={() => setCustomPrompt(defaultPrompt)}
              className="text-[11px] text-sage-dark dark:text-[#9BB99A] hover:underline inline-flex items-center gap-1"
            >
              <RotateCcw size={11} /> Reset to Default
            </button>
          </div>
          <textarea
            value={customPrompt}
            onChange={e => setCustomPrompt(e.target.value)}
            rows={6}
            className="input-field w-full font-mono text-xs leading-relaxed"
          />
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </form>

      {/* Trace Output */}
      {trace && (
        <div className="space-y-4">
          {/* Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label="Model Executed" value={trace.model} sub="Live Gemini API" />
            <StatCard label="Grounding Mode" value={trace.grounding_analysis?.mode} sub={`Top score: ${trace.grounding_analysis?.max_similarity_score}`} />
            <StatCard label="Retrieval Latency" value={`${trace.timings_ms?.retrieval_ms} ms`} sub="Embedding + Cosine" />
            <StatCard label="Total Pipeline Time" value={`${trace.timings_ms?.total_ms} ms`} sub={`LLM: ${trace.timings_ms?.llm_ms} ms`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Top-K Retrieved Chunks */}
            <div className="card p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-forest dark:text-[#F1F3EE]">
                Top-{trace.retrieval?.top_results?.length || 0} Retrieved NCERT Chunks
              </h4>
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto scrollbar-thin pr-1">
                {(trace.retrieval?.top_results || []).map((chunk, idx) => (
                  <div key={chunk.chunk_id} className="p-3 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-forest dark:text-[#F1F3EE]">
                        #{idx + 1} · Ch.{chunk.chapter} (p.{chunk.page})
                      </span>
                      <span className="font-mono font-bold text-sage-dark dark:text-[#9BB99A]">
                        Score: {chunk.score.toFixed(4)}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-cream-300 dark:bg-[#303B33] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-sage dark:bg-[#9BB99A] rounded-full"
                        style={{ width: `${Math.min(100, Math.max(4, chunk.score * 100))}%` }}
                      />
                    </div>
                    <p className="text-xs text-forest/90 dark:text-[#E2E8E0] leading-relaxed">
                      {chunk.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Final Model Response */}
            <div className="card p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-forest dark:text-[#F1F3EE]">
                Final Model Response ({trace.model})
              </h4>
              {trace.llm?.success === false ? (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  {trace.llm?.error || 'LLM execution failed.'}
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-xs sm:text-[13px] text-forest dark:text-[#F1F3EE] whitespace-pre-wrap leading-relaxed max-h-[420px] overflow-y-auto scrollbar-thin">
                  {trace.llm?.answer}
                </div>
              )}
            </div>
          </div>

          {/* Exact Full Prompt Sent to Gemini */}
          <div className="card p-4 space-y-2">
            <button
              type="button"
              onClick={() => setShowFullPrompt(v => !v)}
              className="w-full flex items-center justify-between text-xs font-bold text-forest dark:text-[#F1F3EE]"
            >
              <span>Exact Full Prompt Sent to {trace.model} (System Prompt + Injected RAG Context + Query)</span>
              {showFullPrompt ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showFullPrompt && (
              <pre className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-[11px] font-mono text-forest dark:text-[#E2E8E0] whitespace-pre-wrap max-h-96 overflow-y-auto scrollbar-thin leading-relaxed">
                {trace.full_prompt}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   TAB 4: LIVE SPLIT-SCREEN DEMO
============================================================================ */
function TabLiveSplitDemo({ systemPrompt, modelName }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTrace, setActiveTrace] = useState(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const sendMessage = async (textOverride) => {
    const q = (textOverride ?? input).trim();
    if (!q || sending) return;
    if (!textOverride) setInput('');

    const userMsg = { id: `u_${Date.now()}`, role: 'user', content: q };
    setMessages(prev => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await api.pipelineTrace({
        query: q,
        system_prompt: systemPrompt || undefined,
        top_k: 3,
        context_window: 2,
      });
      setActiveTrace(res);
      const aiMsg = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.llm?.success === false ? (res.llm?.error || 'Error generating response') : res.llm?.answer,
        error: res.llm?.success === false,
        trace: res,
      };
      setMessages(prev => [...prev, aiMsg]);
    } catch (err) {
      setMessages(prev => [
        ...prev,
        { id: `e_${Date.now()}`, role: 'assistant', content: err.message || 'Request failed', error: true },
      ]);
    } finally {
      setSending(false);
    }
  };

  const grounding = activeTrace?.grounding_analysis;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Left Panel: Working Mini-Chat */}
      <div className="card flex flex-col h-[620px] overflow-hidden">
        <div className="px-4 py-3 border-b border-cream-400 dark:border-[#3B473E] flex items-center justify-between bg-cream-200/60 dark:bg-[#1E2520]">
          <div>
            <h3 className="text-xs font-bold text-forest dark:text-[#F1F3EE] font-heading">
              Live Student Mini-Chat
            </h3>
            <p className="text-[11px] text-warm-grey dark:text-[#8E9B90]">
              Connected to <span className="font-mono">{modelName}</span>
            </p>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => { setMessages([]); setActiveTrace(null); }}
              className="btn-secondary !py-1 !px-2.5 text-[11px]"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-3 px-4">
              <BookOpen size={24} className="text-sage-dark dark:text-[#9BB99A]" />
              <p className="text-xs font-semibold text-forest dark:text-[#F1F3EE]">
                Ask a question to watch the RAG trace update live on the right.
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {[
                  'What is a neutralization reaction?',
                  'Explain Ohm’s Law simply',
                  'How do black holes form?',
                ].map(sample => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => sendMessage(sample)}
                    className="text-[11px] px-2.5 py-1 rounded-full bg-cream-200 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-forest dark:text-[#F1F3EE] hover:bg-cream-300 dark:hover:bg-[#303B33]"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map(m => (
              <div
                key={m.id}
                onClick={() => m.trace && setActiveTrace(m.trace)}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-forest dark:bg-[#303B33] text-cream-100 dark:text-[#F1F3EE] rounded-tr-sm'
                      : m.error
                        ? 'bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                        : 'bg-cream-200/80 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] text-forest dark:text-[#F1F3EE] rounded-tl-sm cursor-pointer'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-warm-grey dark:text-[#8E9B90]">
              <Loader2 size={14} className="animate-spin text-sage" />
              <span>Searching NCERT vector store & generating answer...</span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={e => { e.preventDefault(); sendMessage(); }}
          className="p-3 border-t border-cream-400 dark:border-[#3B473E] flex items-center gap-2 bg-cream-100 dark:bg-[#252F29]"
        >
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            disabled={sending}
            placeholder="Ask an NCERT or beyond-book science question..."
            className="input-field flex-1 text-xs"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="btn-primary !py-2 !px-3.5 text-xs inline-flex items-center gap-1"
          >
            <Send size={13} />
            Send
          </button>
        </form>
      </div>

      {/* Right Panel: Real-Time Under-the-Hood Trace */}
      <div className="card flex flex-col h-[620px] overflow-hidden">
        <div className="px-4 py-3 border-b border-cream-400 dark:border-[#3B473E] flex items-center justify-between bg-cream-200/60 dark:bg-[#1E2520]">
          <div>
            <h3 className="text-xs font-bold text-forest dark:text-[#F1F3EE] font-heading">
              Under the Hood — Live RAG Trace
            </h3>
            <p className="text-[11px] text-warm-grey dark:text-[#8E9B90]">
              Updates automatically after every message
            </p>
          </div>
          {activeTrace && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-warm-grey dark:text-[#8E9B90]">
              <Clock size={12} /> {activeTrace.timings_ms?.total_ms} ms
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin">
          {!activeTrace ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-xs text-warm-grey dark:text-[#8E9B90] space-y-2">
              <Layers size={24} className="text-sage-dark dark:text-[#9BB99A]" />
              <p>Send a message in the mini-chat to inspect live retrieval & grounding telemetry.</p>
            </div>
          ) : (
            <>
              {/* Knowledge Grounding Status */}
              <div className="p-3.5 rounded-xl bg-cream-200/70 dark:bg-[#1E2520] border border-cream-400 dark:border-[#3B473E] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-warm-grey dark:text-[#8E9B90]">
                    Knowledge Source Classification
                  </span>
                  <span className={`badge text-[10px] ${
                    grounding?.mode?.includes('NCERT Textbook')
                      ? 'badge-green'
                      : grounding?.mode?.includes('Hybrid')
                        ? 'badge-amber'
                        : 'badge-sage'
                  }`}>
                    <Compass size={11} />
                    {grounding?.mode}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] pt-1">
                  <div>
                    <span className="text-warm-grey dark:text-[#8E9B90] block">Max Cosine Score</span>
                    <strong className="font-mono text-forest dark:text-[#F1F3EE]">{grounding?.max_similarity_score}</strong>
                  </div>
                  <div>
                    <span className="text-warm-grey dark:text-[#8E9B90] block">Avg Score</span>
                    <strong className="font-mono text-forest dark:text-[#F1F3EE]">{grounding?.avg_similarity_score}</strong>
                  </div>
                  <div>
                    <span className="text-warm-grey dark:text-[#8E9B90] block">Chapters Hit</span>
                    <strong className="font-mono text-forest dark:text-[#F1F3EE]">
                      {grounding?.retrieved_chapters?.length ? grounding.retrieved_chapters.map(c => `Ch.${c}`).join(', ') : 'None'}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Retrieved Chunks */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-warm-grey dark:text-[#8E9B90]">
                  Top-{activeTrace.retrieval?.top_results?.length || 0} Retrieved Chunks
                </p>
                {(activeTrace.retrieval?.top_results || []).map((c, idx) => (
                  <div key={c.chunk_id} className="p-3 rounded-xl bg-cream-200/50 dark:bg-[#1E2520] border border-cream-300 dark:border-[#303B33] space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-forest dark:text-[#F1F3EE]">
                        #{idx + 1} · {c.chunk_id} (Ch.{c.chapter}, p.{c.page})
                      </span>
                      <span className="font-mono font-bold text-sage-dark dark:text-[#9BB99A]">
                        {c.score.toFixed(4)}
                      </span>
                    </div>
                    <p className="text-[11px] text-forest/85 dark:text-[#E2E8E0] leading-relaxed line-clamp-4">
                      {c.text}
                    </p>
                  </div>
                ))}
              </div>

              {/* Injected Context */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-warm-grey dark:text-[#8E9B90]">
                  Injected Sliding-Window Context (±{activeTrace.grounding_analysis?.context_window})
                </p>
                <pre className="p-3 rounded-xl bg-cream-200/60 dark:bg-[#1E2520] border border-cream-300 dark:border-[#303B33] text-[11px] font-mono text-forest/85 dark:text-[#E2E8E0] whitespace-pre-wrap max-h-44 overflow-y-auto scrollbar-thin">
                  {activeTrace.injected_context}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }) {
  return (
    <div className="card p-3.5 space-y-0.5">
      <p className="text-[11px] text-warm-grey dark:text-[#8E9B90]">{label}</p>
      <p className="text-sm font-bold text-forest dark:text-[#F1F3EE] truncate font-heading">{value ?? '—'}</p>
      {sub && <p className="text-[10px] text-warm-grey dark:text-[#8E9B90] truncate">{sub}</p>}
    </div>
  );
}
