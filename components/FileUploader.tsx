
import React, { useState } from 'react';
import { UploadCloud, CheckCircle } from 'lucide-react';

interface FileUploaderProps {
  label: string;
  acceptedFile: { name: string } | null;
  onFileLoaded: (content: string, filename: string) => void;
  color?: 'orange' | 'blue';
}

export const FileUploader: React.FC<FileUploaderProps> = ({ 
  label, 
  acceptedFile, 
  onFileLoaded,
  color = 'orange' 
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const theme = {
    orange: {
      borderDrag: 'border-corpora-orange',
      bgDrag: 'bg-corpora-orange/5',
      borderHover: 'hover:border-corpora-orange/40',
      iconBg: 'bg-white text-corpora-orange',
      activeBorder: 'border-emerald-300',
      activeBg: 'bg-emerald-50/30'
    },
    blue: {
      borderDrag: 'border-blue-500',
      bgDrag: 'bg-blue-500/5',
      borderHover: 'hover:border-blue-500/40',
      iconBg: 'bg-white text-blue-500',
      activeBorder: 'border-emerald-300',
      activeBg: 'bg-emerald-50/30'
    }
  }[color];

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    processFile(e.target.files?.[0]);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    processFile(e.dataTransfer.files?.[0]);
  };

  const processFile = (file?: File) => {
    if (!file) return;

    // Handle PDF, DOCX, XLSX, XLS files - Read as Data URL or ArrayBuffer
    // DOCX, XLSX, XLS processing will be handled by the parent component using the base64 data or array buffer
    if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.docx') || file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls')) {
        const reader = new FileReader();
        reader.onload = (event) => {
            const result = event.target?.result as string;
            if (result) {
                onFileLoaded(result, file.name);
            }
        };
        reader.readAsDataURL(file);
        return;
    }

    // Handle CSV files - Read as text
    if (file.name.toLowerCase().endsWith('.csv')) {
        const reader = new FileReader();
        reader.onload = (event) => {
            const result = event.target?.result as string;
            if (result) {
                onFileLoaded(result, file.name);
            }
        };
        reader.readAsText(file);
        return;
    }

    // Handle HTML files - Robust encoding detection
    const reader = new FileReader();
    reader.onload = (event) => {
      const buffer = event.target?.result as ArrayBuffer;
      const arr = new Uint8Array(buffer);
      
      // 1. Check BOM first - Strongest indicator
      let encodingToUse: string | null = null;

      if (arr.length >= 3 && arr[0] === 0xEF && arr[1] === 0xBB && arr[2] === 0xBF) encodingToUse = 'utf-8';
      else if (arr.length >= 2 && arr[0] === 0xFE && arr[1] === 0xFF) encodingToUse = 'utf-16be';
      else if (arr.length >= 2 && arr[0] === 0xFF && arr[1] === 0xFE) encodingToUse = 'utf-16le';

      if (encodingToUse) {
         try {
             const decoder = new TextDecoder(encodingToUse);
             onFileLoaded(decoder.decode(buffer), file.name);
             return;
         } catch(e) { console.warn("BOM decoding failed"); }
      }

      // 2. Try Strict UTF-8
      try {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const decoded = decoder.decode(buffer);
        onFileLoaded(decoded, file.name);
        return;
      } catch (e) {
        // Not valid UTF-8, proceed to heuristics
      }

      // 3. Detect from Meta Tags
      let metaEncoding: string | null = null;
      try {
          const headerDecoder = new TextDecoder('ascii', { fatal: false }); 
          // Use ASCII to read header to find meta tags
          const headerText = headerDecoder.decode(arr.slice(0, 4096)); 
          
          const metaMatch = headerText.match(/<meta[^>]+charset=["']?([a-zA-Z0-9\-]+)["']?/i);
          const contentTypeMatch = headerText.match(/content=["'][^"']*charset=([a-zA-Z0-9\-]+)["']/i);

          if (metaMatch && metaMatch[1]) {
              metaEncoding = metaMatch[1];
          } else if (contentTypeMatch && contentTypeMatch[1]) {
              metaEncoding = contentTypeMatch[1];
          }
      } catch (e) {}

      if (metaEncoding) {
        try {
           const decoder = new TextDecoder(metaEncoding);
           onFileLoaded(decoder.decode(buffer), file.name);
           return;
        } catch (e) {
           console.warn(`Failed to decode with meta encoding ${metaEncoding}`);
        }
      }

      // 4. Default Fallback
      try {
          const decoder = new TextDecoder('windows-1252');
          onFileLoaded(decoder.decode(buffer), file.name);
      } catch (error) {
          console.error("Final fallback failed", error);
          const decoder = new TextDecoder('utf-8');
          onFileLoaded(decoder.decode(buffer), file.name);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  return (
    <div 
      className={`relative group h-40 rounded-2xl border-2 border-dashed transition-all duration-500 ease-out cursor-pointer overflow-hidden
        ${isDragging 
          ? `${theme.borderDrag} ${theme.bgDrag} scale-[1.02] shadow-xl` 
          : `border-slate-200 bg-slate-50/50 ${theme.borderHover} hover:bg-white`
        }
        ${acceptedFile ? `${theme.activeBorder} ${theme.activeBg}` : ''}
      `}
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <input 
        type="file" 
        accept=".html,.htm,.pdf,.docx,.xlsx,.xls,.csv" 
        onChange={handleFileChange}
        onClick={(e) => { (e.target as HTMLInputElement).value = ''; }}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-50"
      />
      
      <div className="flex flex-col items-center justify-center h-full px-6 text-center">
        {acceptedFile ? (
           <div className="animate-in fade-in zoom-in-95 flex flex-col items-center">
             <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-3 shadow-sm">
                <CheckCircle className="w-5 h-5" />
             </div>
             <h3 className="text-xs font-bold text-slate-800 break-all line-clamp-1 max-w-full px-4">{acceptedFile.name}</h3>
             <p className="text-emerald-600 font-medium text-[10px] mt-0.5">Ready</p>
           </div>
        ) : (
          <div className="flex flex-col items-center transition-transform duration-300 group-hover:-translate-y-1">
            <div className={`
              w-10 h-10 rounded-full flex items-center justify-center mb-3 transition-all duration-300
              ${theme.iconBg} shadow-sm group-hover:scale-110 group-hover:shadow-md
            `}>
              <UploadCloud className="w-5 h-5" />
            </div>
            
            <h3 className="text-sm font-bold text-slate-700">{label}</h3>
            <p className="text-[10px] text-slate-400 mt-1 font-medium">Supports HTML, PDF, Word, Excel & CSV</p>
          </div>
        )}
      </div>
    </div>
  );
};
