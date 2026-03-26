import { useState, useMemo, useRef } from 'react';
import { FileUploader } from './components/FileUploader';
import { SegmentRow } from './components/SegmentRow';
import { parseHtmlFile, stripInternalTags, generateExportFile } from './utils/htmlProcessor';
import { Segment } from './types';
import { translateSegment, convertPdfToHtml, convertDocxToHtml } from './services/geminiService';
import { Download, X, Activity, CheckCheck, Sparkles, Pause, Play, Languages, FileSearch, ChevronDown, FileText, Table } from 'lucide-react';
import * as XLSX from 'xlsx';
import Papa from 'papaparse';

interface FileState {
  content: string;
  name: string;
}

type AppMode = 'translation' | 'revision';

const TARGET_LANGUAGES = [
  "American English",
  "British English",
  "Arabic",
  "Simplified Chinese",
  "Traditional Chinese",
  "Dutch",
  "Canadian French",
  "European French",
  "German",
  "Hindi",
  "Italian",
  "Japanese",
  "Korean",
  "Polish",
  "Brazilian Portuguese",
  "European Portuguese",
  "Russian",
  "Latin American Spanish",
  "European Spanish",
  "Turkish",
  "Ukrainian",
  "Vietnamese"
];

export default function App() {
  const [mtFileContent, setMtFileContent] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('');
  const [fileType, setFileType] = useState<'html' | 'pdf' | 'docx' | 'csv' | 'xlsx'>('html');
  
  // Configuration State
  const [mode, setMode] = useState<AppMode>('revision');
  const [targetLang, setTargetLang] = useState<string>('');
  const [inputType, setInputType] = useState<'file' | 'text' | 'spreadsheet'>('file');
  const [inputText, setInputText] = useState<string>('');
  
  const [segments, setSegments] = useState<Segment[]>([]);
  const [mtFile, setMtFile] = useState<FileState | null>(null);

  const [isAutoProcessing, setIsAutoProcessing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const isPausedRef = useRef(false);

  const [processingIds, setProcessingIds] = useState<Set<string>>(new Set());
  const processingIdsRef = useRef<Set<string>>(new Set()); 
  
  const [batchStatus, setBatchStatus] = useState<string>('');
  const currentFileIdRef = useRef<number>(0);

  const togglePause = () => {
    const nextState = !isPaused;
    setIsPaused(nextState);
    isPausedRef.current = nextState;
  };

  const startProject = async () => {
    if ((inputType === 'file' || inputType === 'spreadsheet') && !mtFile) return;
    if (inputType === 'text' && !inputText.trim()) return;
    if (mode === 'translation' && !targetLang.trim()) {
        alert("Please select a target language.");
        return;
    }

    // Set auto processing true immediately to show UI feedback
    setIsAutoProcessing(true);
    setBatchStatus('Initializing...');

    if (inputType === 'text') {
        const lines = inputText.split('\n').filter(line => line.trim().length > 0);
        if (lines.length === 0) {
            alert("No text to process.");
            setIsAutoProcessing(false);
            setBatchStatus("");
            return;
        }

        const initializedSegments: Segment[] = lines.map((line, idx) => {
            return {
                id: `text-${Date.now()}-${idx}`,
                blockId: `block-${idx}`,
                sourceHtml: line,
                sourceTagMap: {},
                mtHtml: line,
                targetHtml: '',
                tagMap: {},
                isLocked: false,
                status: 'new',
                originalElementInfo: {
                    tagName: 'p',
                    attributes: {},
                    isBlock: true
                }
            };
        });

        setMtFileContent("<!-- Text Mode -->");
        setFilename("Text Translation");
        setFileType('html');
        setSegments(initializedSegments);
        
        setProcessingIds(new Set());
        processingIdsRef.current = new Set();
        
        setIsPaused(false);
        isPausedRef.current = false;

        const newFileId = Date.now();
        currentFileIdRef.current = newFileId;
        setBatchStatus(mode === 'translation' ? 'Translating & Auditing...' : 'Improving Collocations...');
        
        processSequentially(initializedSegments, newFileId);
        return;
    }

    if (inputType === 'spreadsheet') {
        setBatchStatus('Parsing spreadsheet...');
        let lines: string[] = [];
        const isCsv = mtFile!.name.toLowerCase().endsWith('.csv');
        
        try {
            if (isCsv) {
                const parsed = Papa.parse(mtFile!.content, { header: false, skipEmptyLines: true });
                lines = parsed.data.map((row: any) => row.join(' | ')).filter((line: string) => line.trim().length > 0);
            } else {
                const base64Data = mtFile!.content.split(',')[1];
                const workbook = XLSX.read(base64Data, { type: 'base64' });
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
                lines = jsonData.map((row: any) => row.join(' | ')).filter((line: string) => line.trim().length > 0);
            }
        } catch (e) {
            console.error("Spreadsheet parsing error:", e);
            alert("Failed to parse spreadsheet. Please ensure it is a valid CSV or Excel file.");
            setIsAutoProcessing(false);
            setBatchStatus("");
            return;
        }

        if (lines.length === 0) {
            alert("No text to process in the spreadsheet.");
            setIsAutoProcessing(false);
            setBatchStatus("");
            return;
        }

        const initializedSegments: Segment[] = lines.map((line, idx) => {
            return {
                id: `spreadsheet-${Date.now()}-${idx}`,
                blockId: `block-${idx}`,
                sourceHtml: line,
                sourceTagMap: {},
                mtHtml: line,
                targetHtml: '',
                tagMap: {},
                isLocked: false,
                status: 'new',
                originalElementInfo: {
                    tagName: 'p',
                    attributes: {},
                    isBlock: true
                }
            };
        });

        setMtFileContent("<!-- Spreadsheet Mode -->");
        setFilename(mtFile!.name);
        setFileType(isCsv ? 'csv' : 'xlsx');
        setSegments(initializedSegments);
        
        setProcessingIds(new Set());
        processingIdsRef.current = new Set();
        
        setIsPaused(false);
        isPausedRef.current = false;

        const newFileId = Date.now();
        currentFileIdRef.current = newFileId;
        setBatchStatus(mode === 'translation' ? 'Translating & Auditing...' : 'Improving Collocations...');
        
        processSequentially(initializedSegments, newFileId);
        return;
    }

    let contentToParse = mtFile!.content;
    const isPdf = mtFile!.name.toLowerCase().endsWith('.pdf');
    const isDocx = mtFile!.name.toLowerCase().endsWith('.docx');

    try {
      if (isPdf) {
          setBatchStatus("Converting PDF to HTML...");
          try {
              contentToParse = await convertPdfToHtml(mtFile!.content);
              setFileType('pdf');
          } catch (e) {
              console.error(e);
              alert("Failed to convert PDF. Please try again or use an HTML file.");
              setIsAutoProcessing(false);
              setBatchStatus("");
              return;
          }
      } else if (isDocx) {
          setBatchStatus("Converting Word to HTML...");
          try {
              contentToParse = await convertDocxToHtml(mtFile!.content);
              setFileType('docx');
          } catch (e) {
              console.error(e);
              alert("Failed to convert Word file. Please try again.");
              setIsAutoProcessing(false);
              setBatchStatus("");
              return;
          }
      } else {
          setFileType('html');
      }

      setBatchStatus("Parsing content...");
      const rawSegments = parseHtmlFile(contentToParse);
      
      if (rawSegments.length === 0) { 
          alert("No parseable text content found in the file."); 
          setIsAutoProcessing(false);
          setBatchStatus("");
          return; 
      }

      const initializedSegments: Segment[] = rawSegments.map(seg => {
        const hasText = stripInternalTags(seg.mtHtml).trim().length > 0;
        return { 
            ...seg, 
            targetHtml: hasText ? '' : seg.mtHtml, 
            status: hasText ? 'new' : 'approved', 
            isLocked: !hasText 
        };
      });
      
      setMtFileContent(contentToParse); // Store the converted HTML
      setFilename(mtFile.name);
      setSegments(initializedSegments);
      
      setProcessingIds(new Set());
      processingIdsRef.current = new Set();
      
      setIsPaused(false);
      isPausedRef.current = false;

      const newFileId = Date.now();
      currentFileIdRef.current = newFileId;
      setBatchStatus(mode === 'translation' ? 'Translating & Auditing...' : 'Improving Collocations...');
      
      // Start processing logic
      processSequentially(initializedSegments, newFileId);
    } catch (e) { 
        console.error(e); 
        alert("Error processing file. See console for details."); 
        setIsAutoProcessing(false);
        setBatchStatus("");
    }
  };

  const processSequentially = async (allSegments: Segment[], fileId: number) => {
    const shadowSegments = [...allSegments];
    const CONCURRENCY = 10; 
    const TIMEOUT_MS = 300000; 
    
    const pendingIndices = shadowSegments.map((s, idx) => (s.status === 'new' || s.status === 'error') ? idx : -1).filter(idx => idx !== -1);
    
    for (let i = 0; i < pendingIndices.length; i += CONCURRENCY) {
        if (currentFileIdRef.current !== fileId) break;
        
        while (isPausedRef.current) {
            if (currentFileIdRef.current !== fileId) break;
            setBatchStatus('Processing Paused');
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        if (currentFileIdRef.current !== fileId) break;

        const batch = pendingIndices.slice(i, i + CONCURRENCY);
        setBatchStatus(`Processing Batch ${Math.floor(i / CONCURRENCY) + 1}...`);
        
        let isBatchActive = true;
        const batchIds = batch.map(idx => shadowSegments[idx].id);
        const completedIds = new Set<string>();
        
        const batchPromises = batch.map(async (idx) => {
            const seg = shadowSegments[idx];
            
            processingIdsRef.current.add(seg.id);
            setProcessingIds(new Set(processingIdsRef.current));
            
            try {
                const prevContext = idx > 0 ? shadowSegments[idx-1].mtHtml : "";
                const nextContext = idx < shadowSegments.length - 1 ? shadowSegments[idx+1].mtHtml : "";

                const { rewriting, analysis } = await translateSegment(seg, prevContext, nextContext, "Source", targetLang, mode);
                
                if (currentFileIdRef.current !== fileId) return;
                if (!isBatchActive) return; 

                if (!processingIdsRef.current.has(seg.id)) return;
                
                completedIds.add(seg.id);

                setSegments(prev => prev.map(s => {
                    if (s.id !== seg.id) return s;
                    if (s.status === 'approved' || s.status === 'draft') return s;
                    
                    return { 
                      ...s, 
                      targetHtml: rewriting,
                      analysis: analysis, 
                      status: 'translated',
                      errorMessage: undefined
                    };
                }));
            } catch (error: any) {
                if (currentFileIdRef.current !== fileId) return;
                if (!isBatchActive) return; 

                if (!processingIdsRef.current.has(seg.id)) return;
                
                completedIds.add(seg.id);
                setSegments(prev => prev.map(s => s.id === seg.id ? { 
                    ...s, 
                    status: 'error', 
                    errorMessage: error instanceof Error ? error.message : String(error)
                } : s));
            } finally {
                if (isBatchActive && processingIdsRef.current.has(seg.id)) {
                   processingIdsRef.current.delete(seg.id);
                   setProcessingIds(new Set(processingIdsRef.current));
                }
            }
        });

        const timeoutPromise = new Promise<void>((_, reject) => 
            setTimeout(() => reject(new Error('TIMEOUT')), TIMEOUT_MS)
        );

        try {
            await Promise.race([Promise.all(batchPromises), timeoutPromise]);
        } catch (error: any) {
            if (error.message === 'TIMEOUT') {
                isBatchActive = false;
                const stuckIds = batchIds.filter(id => !completedIds.has(id));
                setSegments(prev => prev.map(s => stuckIds.includes(s.id) ? { ...s, status: 'error', errorMessage: 'Timeout exceeded (5 min)' } : s));
                stuckIds.forEach(id => processingIdsRef.current.delete(id));
                setProcessingIds(new Set(processingIdsRef.current));
            }
        }
    }
    
    setIsAutoProcessing(false);
    setBatchStatus('Processing Complete');
  };

  const handleManualRetry = async (id: string) => {
    const idx = segments.findIndex(s => s.id === id);
    if (idx === -1) return;
    
    processingIdsRef.current.add(id);
    setProcessingIds(new Set(processingIdsRef.current));
    
    try {
      const prevContext = idx > 0 ? segments[idx-1].mtHtml : "";
      const nextContext = idx < segments.length - 1 ? segments[idx+1].mtHtml : "";
      const { rewriting, analysis } = await translateSegment(segments[idx], prevContext, nextContext, "Source", targetLang, mode);
      
      if (!processingIdsRef.current.has(id)) return;

      setSegments(prev => prev.map(s => s.id === id ? { 
        ...s, 
        targetHtml: rewriting,
        analysis: analysis,
        status: 'translated',
        errorMessage: undefined
      } : s));
    } catch (e) { 
       if (processingIdsRef.current.has(id)) {
          const errorMsg = e instanceof Error ? e.message : String(e);
          setSegments(prev => prev.map(s => s.id === id ? { ...s, status: 'error', errorMessage: errorMsg } : s));
       }
    }
    finally { 
       if (processingIdsRef.current.has(id)) {
          processingIdsRef.current.delete(id);
          setProcessingIds(new Set(processingIdsRef.current)); 
       }
    }
  };

  const handleCancelSegment = (id: string) => {
      if (processingIdsRef.current.has(id)) {
          processingIdsRef.current.delete(id);
          setProcessingIds(new Set(processingIdsRef.current));
      }
      setSegments(prev => prev.map(s => s.id === id ? { ...s, status: 'draft' } : s));
  };

  const handleApproveAll = () => {
    const actionable = segments.filter(s => !s.isLocked);
    if (!actionable.length) return;

    currentFileIdRef.current = Date.now(); 
    setIsAutoProcessing(false);
    setIsPaused(false);
    isPausedRef.current = false;
    
    processingIdsRef.current = new Set();
    setProcessingIds(new Set());
    
    setBatchStatus('All segments approved');

    setSegments(prev => prev.map(s => {
        if (s.isLocked) return s; 
        const content = (s.targetHtml && s.targetHtml.trim()) ? s.targetHtml : s.mtHtml;
        return { 
            ...s, 
            status: 'approved', 
            targetHtml: content 
        };
    }));

    setTimeout(() => setBatchStatus('Done'), 2000);
  };

  const handleExport = () => {
    if (!mtFileContent) return;

    if (mtFileContent === "<!-- Text Mode -->") {
        const textContent = segments.map(seg => seg.targetHtml || seg.mtHtml).join('\n');
        const blob = new Blob([textContent], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Translated_Text.txt`;
        a.click();
        return;
    }

    if (mtFileContent === "<!-- Spreadsheet Mode -->") {
        const data = segments.map(seg => [seg.sourceHtml, seg.targetHtml || seg.mtHtml]);
        const ws = XLSX.utils.aoa_to_sheet([["Original", "Translated"], ...data]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Translations");
        if (fileType === 'csv') {
            const csv = XLSX.utils.sheet_to_csv(ws);
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Translated_${filename}`;
            a.click();
        } else {
            XLSX.writeFile(wb, `Translated_${filename}`);
        }
        return;
    }

    const cleanSegments = segments.map(seg => ({ ...seg, targetHtml: seg.targetHtml || seg.mtHtml }));
    const res = generateExportFile(mtFileContent, cleanSegments);
    
    // For PDF and Docx source, we export as Word Doc (HTML with .doc extension and correct MIME type)
    if (fileType === 'pdf' || fileType === 'docx') {
       const blob = new Blob(['\ufeff', res], { type: 'application/msword' });
       const url = URL.createObjectURL(blob);
       const a = document.createElement('a');
       a.href = url;
       a.download = `${filename.replace(/\.(pdf|docx)$/i, '')}_${mode === 'translation' ? 'translated' : 'polished'}.doc`;
       a.click();
    } else {
       // Standard HTML Export
       const blob = new Blob([res], { type: 'text/html' });
       const url = URL.createObjectURL(blob);
       const a = document.createElement('a');
       a.href = url;
       a.download = `${filename.replace(/\.html?$/i, '')}_${mode === 'translation' ? 'translated' : 'polished'}.html`;
       a.click();
    }
  };

  const stats = useMemo(() => {
    const relevant = segments.filter(s => stripInternalTags(s.mtHtml).trim().length > 0);
    const done = relevant.filter(s => ['approved', 'translated'].includes(s.status)).length;
    return { total: relevant.length, done, percent: relevant.length ? Math.round((done/relevant.length)*100) : 0 };
  }, [segments]);

  if (!mtFileContent) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 font-sans">
        <div className="max-w-4xl w-full grid grid-cols-1 md:grid-cols-2 bg-white rounded-3xl shadow-2xl overflow-hidden border border-slate-100">
          <div className="bg-slate-900 p-12 text-white flex flex-col justify-between">
             <div>
                <div className="flex items-center gap-3 mb-8 text-corpora-orange">
                   <Sparkles className="w-8 h-8" />
                   <span className="font-display font-bold text-xl tracking-wider text-white">CORPORA</span>
                </div>
                <h1 className="text-4xl font-display font-bold leading-tight mb-6">Achieve Linguistic <span className="text-corpora-orange">Precision</span>.</h1>
                <p className="text-slate-400">The professional environment for translation and high-stakes content refinement.</p>
             </div>
             <div className="mt-8 space-y-4">
                {[
                  "Automated Quality Assurance", 
                  "Native-Level Fluency", 
                  "Context-Aware Accuracy", 
                  "Seamless Formatting Preservation"
                ].map((item, i) => (
                  <div key={i} className="flex items-center gap-3 text-sm text-slate-300">
                    <CheckCheck className="w-4 h-4 text-emerald-400" />
                    {item}
                  </div>
                ))}
             </div>
          </div>
          <div className="p-12 flex flex-col justify-center gap-6">
             {/* Mode Selection */}
             <div className="flex bg-slate-100 p-1 rounded-xl">
               <button 
                 onClick={() => setMode('translation')}
                 className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-lg text-sm font-bold transition-all ${mode === 'translation' ? 'bg-white text-corpora-orange shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
               >
                 <Languages className="w-4 h-4" /> Translation
               </button>
               <button 
                 onClick={() => setMode('revision')}
                 className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-lg text-sm font-bold transition-all ${mode === 'revision' ? 'bg-white text-corpora-orange shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
               >
                 <FileSearch className="w-4 h-4" /> Revision
               </button>
             </div>

             {/* Language Selection - Only visible for translation */}
             <div className={`transition-all duration-300 ${mode === 'translation' ? 'opacity-100 max-h-24' : 'opacity-0 max-h-0 overflow-hidden'}`}>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-2">
                    Target Language
                </label>
                <div className="relative">
                    <select
                        value={targetLang}
                        onChange={(e) => setTargetLang(e.target.value)}
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:border-corpora-orange focus:ring-1 focus:ring-corpora-orange/20 transition-all text-slate-700 appearance-none cursor-pointer"
                    >
                        <option value="" disabled>Select a language...</option>
                        {TARGET_LANGUAGES.map(lang => (
                            <option key={lang} value={lang}>{lang}</option>
                        ))}
                    </select>
                    <div className="absolute inset-y-0 right-0 flex items-center px-4 pointer-events-none text-slate-500">
                        <ChevronDown className="w-4 h-4" />
                    </div>
                </div>
             </div>

             {/* Input Type Selection */}
             <div className="flex bg-slate-100 p-1 rounded-xl">
               <button 
                 onClick={() => setInputType('file')}
                 className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-bold transition-all ${inputType === 'file' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
               >
                 <FileText className="w-4 h-4" /> File
               </button>
               <button 
                 onClick={() => setInputType('text')}
                 className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-bold transition-all ${inputType === 'text' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
               >
                 <Languages className="w-4 h-4" /> Text
               </button>
               <button 
                 onClick={() => setInputType('spreadsheet')}
                 className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-bold transition-all ${inputType === 'spreadsheet' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
               >
                 <Table className="w-4 h-4" /> Spreadsheet
               </button>
             </div>

             {inputType === 'file' || inputType === 'spreadsheet' ? (
                 <FileUploader 
                    label={inputType === 'spreadsheet' ? "Upload Excel or CSV" : "Upload HTML, PDF or Word"} 
                    acceptedFile={mtFile ? { name: mtFile.name } : null} 
                    onFileLoaded={(c, n) => setMtFile({content: c, name: n})} 
                    color="orange"
                 />
             ) : (
                 <textarea
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="Enter text here. Each line will be treated as a separate segment..."
                    className="w-full h-40 p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-corpora-orange focus:ring-1 focus:ring-corpora-orange/20 resize-none"
                 />
             )}
             
             <button 
                onClick={startProject} 
                disabled={((inputType === 'file' || inputType === 'spreadsheet') && !mtFile) || (inputType === 'text' && !inputText.trim()) || (mode === 'translation' && !targetLang.trim())} 
                className={`w-full py-5 rounded-2xl text-lg font-bold flex items-center justify-center gap-3 transition-all ${(((inputType === 'file' || inputType === 'spreadsheet') && mtFile) || (inputType === 'text' && inputText.trim())) && (mode !== 'translation' || targetLang.trim()) ? 'bg-corpora-orange text-white shadow-xl hover:-translate-y-1' : 'bg-slate-100 text-slate-300 cursor-not-allowed'}`}
             >
                {mode === 'translation' ? 'Start Translation' : 'Start Revision'} <Activity className="w-5 h-5" />
             </button>
             <p className="text-center text-xs text-slate-400">Powered by Gemini 3 Pro</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-slate-50/50 overflow-hidden">
      <header className="bg-white border-b border-slate-200 h-20 px-6 flex items-center justify-between z-40 shadow-sm">
         <div className="flex items-center gap-4">
             <div className={`p-2 rounded-lg ${mode === 'translation' ? 'bg-blue-50 text-blue-600' : 'bg-orange-50 text-corpora-orange'}`}>
                 {mode === 'translation' ? <Languages className="w-5 h-5" /> : <Sparkles className="w-5 h-5" />}
             </div>
             <div className="flex flex-col">
                <h2 className="text-sm font-bold text-slate-800 truncate max-w-[200px]">{filename}</h2>
                <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded uppercase">{mode === 'translation' ? `Target: ${targetLang}` : `Mode: Collocation Revision`}</span>
                    {fileType === 'pdf' && (
                       <span className="flex items-center gap-1 text-[10px] font-bold text-red-500 bg-red-50 px-1.5 py-0.5 rounded border border-red-100">
                          <FileText className="w-3 h-3" /> PDF Source
                       </span>
                    )}
                    {fileType === 'docx' && (
                       <span className="flex items-center gap-1 text-[10px] font-bold text-blue-500 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">
                          <FileText className="w-3 h-3" /> DOCX Source
                       </span>
                    )}
                    {batchStatus && batchStatus !== 'Processing Complete' && (
                        <span className="flex items-center gap-1.5 text-[10px] text-corpora-orange font-bold animate-pulse">
                            <Activity className="w-3 h-3" />
                            {batchStatus}
                        </span>
                    )}
                </div>
             </div>
         </div>
         <div className="flex flex-col items-center">
            <div className="flex items-center gap-4">
              <span className="text-xl font-display font-bold text-slate-800">Progress: {stats.percent}%</span>
              {isAutoProcessing && (
                <button 
                  onClick={togglePause}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border transition-all shadow-sm
                    ${isPaused 
                      ? 'bg-emerald-50 text-emerald-600 border-emerald-200 hover:bg-emerald-100' 
                      : 'bg-amber-50 text-amber-600 border-amber-200 hover:bg-amber-100'}`}
                >
                  {isPaused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3 fill-current" />}
                  {isPaused ? 'Resume' : 'Pause'}
                </button>
              )}
            </div>
            <div className="w-48 h-1.5 bg-slate-100 rounded-full mt-1 overflow-hidden relative">
               <div 
                 className={`h-full bg-corpora-orange transition-all duration-500 ${isPaused ? 'opacity-50' : ''}`} 
                 style={{ width: `${stats.percent}%` }} 
               />
            </div>
         </div>
         <div className="flex gap-2">
            <button 
              onClick={handleApproveAll}
              className="flex items-center gap-2 px-4 py-2.5 bg-emerald-100 text-emerald-700 text-sm font-bold rounded-xl hover:bg-emerald-200 transition-all active:scale-95"
              title="Approve all segments immediately"
            >
              <CheckCheck className="w-4 h-4" /> Approve All
            </button>
            <button 
              onClick={() => { setMtFileContent(null); setMtFile(null); setInputText(''); }} 
              className="flex items-center gap-2 px-4 py-2.5 bg-slate-100 text-slate-600 text-sm font-bold rounded-xl hover:bg-slate-200 transition-all"
            >
              <X className="w-4 h-4" /> New Session
            </button>
            <button 
              onClick={handleExport} 
              className="flex items-center gap-2 px-6 py-2.5 bg-slate-900 text-white text-sm font-bold rounded-xl hover:bg-slate-800 transition-all shadow-lg"
            >
              <Download className="w-4 h-4" /> {inputType === 'spreadsheet' ? (fileType === 'csv' ? 'Export CSV' : 'Export Excel') : (inputType === 'text' ? 'Export Text' : (fileType === 'pdf' || fileType === 'docx' ? 'Export Word' : 'Export'))}
            </button>
         </div>
      </header>
      <div className="flex-1 overflow-y-auto bg-slate-50/50 p-4">
          <div className="max-w-[85rem] mx-auto space-y-px bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="grid grid-cols-[3rem_1fr_1fr] bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                <div className="py-3 text-center border-r border-slate-200/50">#</div>
                <div className="py-3 px-6">Original</div>
                <div className="py-3 px-6 border-l border-slate-200/50">{mode === 'translation' ? 'Translation' : 'Revision'}</div>
              </div>
              <div className="divide-y divide-slate-100">
                {segments.filter(seg => stripInternalTags(seg.mtHtml).trim().length > 0).map((seg, idx) => (
                    <SegmentRow 
                      key={seg.id} 
                      segment={seg} 
                      index={idx} 
                      onUpdate={(id, val) => setSegments(prev => prev.map(s => s.id === id ? { ...s, targetHtml: val } : s))} 
                      onStatusChange={(id, status) => setSegments(prev => prev.map(s => s.id === id ? { ...s, status } : s))} 
                      onRetry={handleManualRetry}
                      onCancel={handleCancelSegment}
                      isBatchTranslating={processingIds.has(seg.id)} 
                    />
                ))}
              </div>
          </div>
      </div>
    </div>
  );
}
