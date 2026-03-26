
import React, { useEffect, useRef, useState } from 'react';
import { Segment, TagMap } from '../types';
import { Check, RotateCcw, Eye, EyeOff, Image as ImageIcon, AlertCircle, RefreshCw, Loader2, BookOpen, X, Sparkles, MessageSquareQuote, Lightbulb, AlignLeft, Copy, PenLine, Terminal, Trophy, Info } from 'lucide-react';

const escapeText = (text: string) => {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
};

const renderFormattedText = (text: string) => {
  if (!text) return null;

  let html = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  html = html.replace(/(\*\*|__)(.*?)\1/g, '<strong class="font-bold text-slate-900">$2</strong>');
  html = html.replace(/(\*|_)(.*?)\1/g, '<em class="italic text-slate-800">$2</em>');
  html = html.replace(/`([^`]+)`/g, '<code class="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded text-corpora-orange border border-slate-200">$1</code>');
  html = html.replace(/(?:^|\n)\s*-\s+(.*?)(?=\n|$)/g, '<div class="flex items-start gap-2 mt-1"><span class="text-slate-400">•</span><span>$1</span></div>');
  html = html.replace(/(?:^|\n)\s*\d+\.\s+(.*?)(?=\n|$)/g, '<div class="flex items-start gap-2 mt-1"><span class="text-slate-400">›</span><span>$1</span></div>');
  html = html.replace(/\n/g, '<br />');

  return <span dangerouslySetInnerHTML={{ __html: html }} className="block" />;
};

interface SegmentRowProps {
  segment: Segment;
  index: number;
  onUpdate: (id: string, newText: string) => void;
  onStatusChange: (id: string, status: Segment['status']) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
  isBatchTranslating?: boolean;
}

const TagBadge: React.FC<{ id: number | string, type?: string, isClose?: boolean, tagDef?: any }> = ({ id, type, isClose = false, tagDef }) => {
  const isImg = tagDef?.tagName === 'img';
  if (isImg && type === 'self') {
    return (
      <span className="select-none inline-flex items-center justify-center h-4 px-1 mx-[1px] rounded-sm bg-sky-50 text-sky-600 border border-sky-200 text-[9px] font-mono font-bold align-middle cursor-help hover:bg-sky-100 transition-colors gap-0.5 shadow-sm">
        <ImageIcon className="w-2.5 h-2.5" />
        {id}
      </span>
    );
  }
  return (
    <span className={`select-none inline-flex items-center justify-center h-4 px-1 mx-[1px] rounded-sm text-[9px] font-mono font-bold align-middle cursor-default transition-all shadow-sm ${isClose ? 'bg-slate-100 text-slate-400 border border-slate-200' : 'bg-corpora-orange/5 text-corpora-orange border border-corpora-orange/20'}`}>
      {isClose ? `</${id}>` : (type === 'self' ? `<${id}/>` : `<${id}>`)}
    </span>
  );
};

const HighlightedText: React.FC<{ text: string; tagMap: TagMap }> = ({ text, tagMap }) => {
  if (!text) return <span className="text-slate-300 italic">No content</span>;
  const parts = text.split(/(<\/?\s*\d+\s*\/?>)/g);
  let cursor = 0;
  const parseNodes = (): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    while (cursor < parts.length) {
      const part = parts[cursor];
      if (!part) { cursor++; continue; }
      const openMatch = part.match(/^<\s*(\d+)\s*>$/);
      const closeMatch = part.match(/^<\/\s*(\d+)\s*>$/);
      const selfCloseMatch = part.match(/^<\s*(\d+)\s*\/>$/);
      if (openMatch) {
        const id = parseInt(openMatch[1]);
        const tagDef = tagMap[id];
        cursor++;
        const children = parseNodes();
        nodes.push(<span key={`g-${id}-${cursor}`} className="group/tag inline"><TagBadge id={id} tagDef={tagDef} /><span className="text-slate-700">{children}</span><TagBadge id={id} isClose tagDef={tagDef} /></span>);
      } else if (closeMatch) { cursor++; return nodes; }
      else if (selfCloseMatch) {
        cursor++;
        const id = parseInt(selfCloseMatch[1]);
        const tagDef = tagMap[id];
        nodes.push(<TagBadge key={`sc-${id}-${cursor}`} id={id} type="self" tagDef={tagDef} />);
      } else { cursor++; nodes.push(<span key={`txt-${cursor}`} dangerouslySetInnerHTML={{ __html: part }} />); }
    }
    return nodes;
  };
  return <div className="font-sans text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words">{parseNodes()}</div>;
};

const TagEditor: React.FC<{ html: string; onChange: (val: string) => void; tagMap: TagMap; isError?: boolean }> = ({ html, onChange, tagMap, isError }) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastHtmlRef = useRef(html);
  
  const renderToDom = (str: string) => {
    const parts = str.split(/(<\/?\s*\d+\s*\/?>)/g);
    let htmlOut = '';
    parts.forEach(part => {
      if (part.match(/^<\/?\s*\d+\s*\/?>$/)) {
        const idMatch = part.match(/\d+/);
        const id = idMatch ? parseInt(idMatch[0]) : null;
        const tagDef = id ? tagMap[id] : null;
        const isImg = tagDef?.tagName === 'img';
        let display = part.replace(/\s/g, '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        let classes = isImg ? "bg-sky-50 text-sky-600 border-sky-200" : "bg-corpora-orange/10 text-corpora-orange border-corpora-orange/20";
        htmlOut += `<span contenteditable="false" class="select-none inline-flex items-center justify-center h-4 px-1 mx-[1px] rounded-sm border text-[9px] font-mono font-bold align-middle cursor-col-resize shadow-sm ${classes}" data-tag="${part.replace(/"/g, '&quot;')}">${display}</span>`;
      } else { 
        let text = escapeText(part);
        text = text.replace(/&lt;(\/?)(b|i|u|strong|em)&gt;/gi, '<$1$2>');
        text = text.replace(/(\*\*|__)(.*?)\1/g, '<b>$2</b>');
        text = text.replace(/(\*|_)(.*?)\1/g, '<i>$2</i>');
        htmlOut += text; 
      }
    });
    return htmlOut;
  };

  useEffect(() => {
    if (editorRef.current && html !== lastHtmlRef.current) {
        if (document.activeElement !== editorRef.current) {
             editorRef.current.innerHTML = renderToDom(html);
             lastHtmlRef.current = html;
        }
    }
  }, [html]);

  useEffect(() => { 
    if (editorRef.current && !editorRef.current.innerHTML) editorRef.current.innerHTML = renderToDom(html); 
  }, []);

  const handleInput = () => {
    if (editorRef.current) {
      const getVal = (el: HTMLElement): string => {
         let t = '';
         el.childNodes.forEach(n => {
            if (n.nodeType === Node.TEXT_NODE) t += n.textContent || '';
            else if (n.nodeType === Node.ELEMENT_NODE) {
               const e = n as HTMLElement;
               const tagName = e.tagName.toUpperCase();
               if (e.hasAttribute('data-tag')) {
                   t += e.getAttribute('data-tag');
               }
               else if (tagName === 'BR') {
                   t += '\n';
               }
               else if (['B', 'STRONG', 'I', 'EM', 'U'].includes(tagName)) {
                   const inner = getVal(e);
                   const tag = (tagName === 'B' || tagName === 'STRONG') ? 'b' : (tagName === 'U' ? 'u' : 'i');
                   t += `<${tag}>${inner}</${tag}>`;
               }
               else {
                   t += getVal(e);
               }
            }
         });
         return t;
      }
      const newText = getVal(editorRef.current);
      lastHtmlRef.current = newText;
      onChange(newText);
    }
  };

  return (
    <div
      ref={editorRef} 
      contentEditable 
      suppressContentEditableWarning 
      onInput={handleInput}
      className={`w-full min-h-[14rem] outline-none font-sans text-[13px] leading-relaxed whitespace-pre-wrap break-words p-5 rounded-xl border transition-all duration-200 ${isError ? 'bg-red-50 border-red-200 text-red-800' : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 focus:bg-white focus:border-corpora-orange focus:ring-4 focus:ring-corpora-orange/5'} empty:before:content-['Refining...'] empty:before:text-slate-400 empty:before:italic`}
      spellCheck={false}
    />
  );
};

export const SegmentRow: React.FC<SegmentRowProps> = ({ 
  segment, index, onUpdate, onStatusChange, onRetry, onCancel, isBatchTranslating 
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  
  const isApproved = segment.status === 'approved';
  const isError = segment.status === 'error';
  const isTranslated = segment.status === 'translated';
  const isPending = isBatchTranslating;
  
  const statusColor = isApproved ? 'bg-emerald-500' : isError ? 'bg-red-500' : isPending ? 'bg-corpora-orange' : isTranslated ? 'bg-blue-400' : 'bg-slate-200';
  
  const hasAnalysis = segment.analysis && segment.analysis.length > 0;
  const analysisItem = hasAnalysis ? segment.analysis![0] : null;

  const handleManualReview = () => {
     if (!segment.targetHtml || !segment.targetHtml.trim()) {
         onUpdate(segment.id, segment.mtHtml);
     }
     onStatusChange(segment.id, 'draft');
  };

  const getRatingColor = (rating?: number) => {
    if (!rating) return 'bg-slate-400';
    if (rating >= 900) return 'bg-emerald-500';
    if (rating >= 700) return 'bg-blue-500';
    if (rating >= 500) return 'bg-amber-500';
    return 'bg-red-500';
  };

  return (
    <div 
      className={`group/row relative grid grid-cols-[3rem_1fr_1fr] bg-white transition-all duration-300 ${isApproved ? 'bg-emerald-50/10' : ''} ${isError ? 'bg-red-50/20' : ''} hover:bg-slate-50`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Index Column */}
      <div className="relative flex flex-col items-center pt-8 border-r border-slate-100 bg-slate-50/30 text-slate-400 font-mono text-[10px]">
         <span>{index + 1}</span>
         <div className={`absolute left-0 top-0 bottom-0 w-1 ${statusColor} transition-colors duration-500`} />
         <div className="mt-4">
             {isApproved && <Check className="w-3 h-3 text-emerald-500" />}
             {isError && <AlertCircle className="w-3 h-3 text-red-500" />}
             {isPending && <div className="w-1.5 h-1.5 rounded-full bg-corpora-orange animate-ping" />}
             {!isApproved && !isError && !isPending && isTranslated && <div className="w-1.5 h-1.5 rounded-full bg-blue-400" />}
         </div>
      </div>

      {/* MT Column (Locked) */}
      <div className="p-6 border-r border-slate-100 relative group/mt bg-slate-50/40">
        <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-2 select-none flex items-center gap-2">
            Source Text
        </div>
        <HighlightedText text={segment.mtHtml} tagMap={segment.tagMap} />
      </div>

      {/* MTPE / Target Column (Editable) */}
      <div className="p-6 relative group/target flex flex-col justify-start min-h-[14rem]">
        <div className="text-[9px] font-bold text-corpora-orange uppercase tracking-wider mb-2 select-none flex items-center gap-2">
            Refined Output
        </div>
          {isPending && (
            <div className="absolute inset-0 z-50 bg-white/90 backdrop-blur-[2px] flex flex-col items-center justify-center rounded-xl animate-in fade-in duration-200">
               <Loader2 className="w-8 h-8 text-corpora-orange animate-spin mb-3" />
               <span className="text-xs font-bold text-corpora-orange tracking-wider uppercase mb-3">Auditing & Refining...</span>
               <button
                  onClick={() => onCancel(segment.id)}
                  className="px-3 py-1.5 bg-white border border-slate-200 text-slate-500 text-[10px] font-bold uppercase tracking-wider rounded-lg hover:bg-slate-50 hover:text-red-500 hover:border-red-200 transition-colors shadow-sm cursor-pointer"
               >
                  Cancel
               </button>
            </div>
          )}

          {showAnalysis && analysisItem && (
             <div className="absolute inset-0 z-50 bg-white shadow-2xl rounded-xl border border-slate-200 overflow-hidden flex flex-col animate-in slide-in-from-right-4 duration-300">
                <div className="p-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
                    <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-corpora-orange" />
                        <span className="text-xs font-bold tracking-widest uppercase">Analysis & Rationale</span>
                    </div>
                    <button onClick={() => setShowAnalysis(false)} className="hover:text-corpora-orange transition-colors">
                        <X className="w-4 h-4" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-6">
                    {/* Rating Gauge Section */}
                    {analysisItem.rating !== undefined && (
                      <div className="bg-slate-50 p-6 rounded-2xl border border-slate-200/60 shadow-inner flex flex-col items-center text-center">
                         <div className="flex items-center gap-2 mb-4 text-slate-500">
                            <Trophy className="w-4 h-4" />
                            <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Quality Score</span>
                         </div>
                         <div className="relative flex items-center justify-center">
                            <svg className="w-24 h-24 transform -rotate-90">
                               <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="6" fill="transparent" className="text-slate-200" />
                               <circle 
                                  cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="6" fill="transparent" 
                                  strokeDasharray={251.2} 
                                  strokeDashoffset={251.2 - (251.2 * analysisItem.rating / 1000)}
                                  strokeLinecap="round"
                                  className={`${getRatingColor(analysisItem.rating).replace('bg-', 'text-')} transition-all duration-1000 ease-out`}
                               />
                            </svg>
                            <div className="absolute flex flex-col items-center">
                               <span className="text-2xl font-display font-extrabold text-slate-800">{analysisItem.rating}</span>
                               <span className="text-[8px] font-bold text-slate-400 uppercase tracking-tighter">/ 1000</span>
                            </div>
                         </div>
                         <p className="mt-4 text-[11px] font-medium text-slate-500 max-w-[200px]">
                            {analysisItem.rating >= 950 ? "Near-perfect translation with natural flow." : 
                             analysisItem.rating >= 800 ? "Strong translation with minor refinement needed." :
                             "Significant improvements applied to reach 1000/1000 quality."}
                         </p>
                      </div>
                    )}

                    {/* Explanation / Rationale */}
                    <div className="space-y-4">
                        {analysisItem.explanation && (
                            <div className="bg-corpora-orange/5 p-4 rounded-xl border border-corpora-orange/10 relative overflow-hidden group">
                                <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                                    <MessageSquareQuote className="w-8 h-8" />
                                </div>
                                <div className="flex items-center gap-1.5 mb-3 text-corpora-orange">
                                    <Info className="w-3 h-3" />
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Expert Explanation</span>
                                </div>
                                <div className="text-[13px] text-slate-700 leading-relaxed pl-1 relative z-10">
                                    {renderFormattedText(analysisItem.explanation)}
                                </div>
                            </div>
                        )}
                        
                        {!analysisItem.explanation && analysisItem.rationale && (
                            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                <div className="flex items-center gap-1.5 mb-2 text-slate-500">
                                    <MessageSquareQuote className="w-3 h-3" />
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Edit Rationale</span>
                                </div>
                                <div className="text-[13px] text-slate-700 leading-relaxed pl-1">
                                    {renderFormattedText(analysisItem.rationale)}
                                </div>
                            </div>
                        )}

                        {analysisItem.understanding && (
                            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                                <div className="flex items-center gap-1.5 mb-2 text-slate-400">
                                    <Lightbulb className="w-3 h-3" />
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Context & Intent</span>
                                </div>
                                <div className="text-[13px] text-slate-700 leading-relaxed pl-1">
                                    {renderFormattedText(analysisItem.understanding)}
                                </div>
                            </div>
                        )}
                        
                        {analysisItem.textWithoutTags && (
                            <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-100">
                                <div className="flex items-center gap-1.5 mb-2 text-emerald-600">
                                    <AlignLeft className="w-3 h-3" />
                                    <span className="text-[10px] font-bold uppercase tracking-wider">Clean Text (1000 Version)</span>
                                </div>
                                <div className="text-[13px] text-slate-700 leading-relaxed pl-1 italic font-medium">
                                    "{analysisItem.textWithoutTags}"
                                </div>
                            </div>
                        )}
                    </div>
                </div>
             </div>
          )}

          {isError ? (
                <div className="flex flex-col items-stretch justify-center h-full p-4 bg-red-50/50 rounded-xl border border-red-200 border-dashed overflow-hidden">
                    <div className="flex flex-col items-center mb-4">
                        <AlertCircle className="w-6 h-6 text-red-400 mb-2" />
                        <p className="text-sm font-semibold text-red-600">Audit Failed</p>
                    </div>
                    
                    {segment.errorMessage && (
                        <div className="flex-1 bg-white/50 rounded-lg p-3 border border-red-100 overflow-y-auto mb-4 max-h-32">
                           <div className="flex items-center gap-1.5 mb-1.5 text-red-500">
                              <Terminal className="w-3 h-3" />
                              <span className="text-[9px] font-bold uppercase tracking-wider">Error Log</span>
                           </div>
                           <code className="text-[11px] font-mono text-red-700 break-words leading-tight">
                              {segment.errorMessage}
                           </code>
                        </div>
                    )}

                    <div className="flex gap-2 justify-center">
                        <button onClick={() => onRetry(segment.id)} className="px-4 py-2 bg-white text-red-600 border border-red-200 text-xs font-bold rounded-lg hover:bg-red-50 transition-colors shadow-sm">
                            Try Again
                        </button>
                        <button onClick={handleManualReview} className="px-4 py-2 bg-white text-slate-600 border border-slate-200 text-xs font-bold rounded-lg hover:bg-slate-50 transition-colors shadow-sm flex items-center gap-2">
                            <PenLine className="w-3 h-3" />
                            Manual Review
                        </button>
                    </div>
                </div>
            ) : showRaw ? (
              <textarea 
                  className="w-full h-full min-h-[14rem] text-[13px] font-mono text-slate-700 bg-slate-50 p-5 rounded-xl outline-none resize-none border border-slate-200 focus:border-corpora-orange focus:bg-white transition-all leading-relaxed"
                  value={segment.targetHtml}
                  onChange={e => { onUpdate(segment.id, e.target.value); onStatusChange(segment.id, 'draft'); }}
              />
            ) : (
              <TagEditor html={segment.targetHtml} tagMap={segment.tagMap} onChange={val => { onUpdate(segment.id, val); onStatusChange(segment.id, 'draft'); }} />
            )}

        {!isError && (
          <div className={`absolute top-2 right-2 p-1.5 flex gap-1 bg-white/90 backdrop-blur-sm rounded-lg border border-slate-100 shadow-sm z-10 transition-all duration-200 ease-out transform ${isHovered || isPending ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-1 pointer-events-none'}`}>
              <button 
                onClick={() => {
                  onUpdate(segment.id, segment.mtHtml);
                  onStatusChange(segment.id, 'draft');
                }}
                disabled={isPending}
                className="p-2 rounded-md text-slate-400 hover:text-corpora-orange hover:bg-orange-50 transition-all" 
                title="Copy Source"
              >
                  <Copy className="w-4 h-4" />
              </button>
              <button 
                onClick={() => setShowAnalysis(true)} 
                disabled={!hasAnalysis}
                className={`p-2 rounded-md transition-all ${hasAnalysis ? 'text-slate-400 hover:text-corpora-orange hover:bg-orange-50' : 'text-slate-200 cursor-not-allowed'}`} 
                title={analysisItem?.rating ? `Rating: ${analysisItem.rating}/1000` : "View Analysis"}
              >
                  <BookOpen className="w-4 h-4" />
              </button>
              <button onClick={() => setShowRaw(!showRaw)} className="p-2 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all" title="Toggle Code View">
                  {showRaw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button onClick={() => onRetry(segment.id)} disabled={isPending} className="p-2 rounded-md text-slate-400 hover:text-corpora-orange hover:bg-orange-50 transition-all" title="Re-audit Segment">
                  <RefreshCw className={`w-4 h-4 ${isPending ? 'animate-spin' : ''}`} />
              </button>
              <button onClick={() => onStatusChange(segment.id, isApproved ? 'draft' : 'approved')} className={`ml-1 px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 ${isApproved ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-slate-100 text-slate-600 hover:bg-emerald-500 hover:text-white'}`}>
                  {isApproved ? <RotateCcw className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                  {isApproved ? 'Revise' : 'Approve'}
              </button>
          </div>
        )}
      </div>
    </div>
  );
}