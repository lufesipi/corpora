
import { Segment, TagMap, TagType } from '../types';

let globalTagIdCounter = 1;

// Helper to serialize attributes
const getAttributes = (el: Element): Record<string, string> => {
  const attrs: Record<string, string> = {};
  if (el.hasAttributes()) {
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      attrs[attr.name] = attr.value;
    }
  }
  return attrs;
};

// Helper to reconstruct attributes
const applyAttributes = (el: Element, attrs: Record<string, string> | NamedNodeMap) => {
  if (attrs instanceof NamedNodeMap) {
    for (let i = 0; i < attrs.length; i++) {
        el.setAttribute(attrs[i].name, attrs[i].value);
    }
  } else {
    Object.entries(attrs).forEach(([key, value]) => {
      el.setAttribute(key, value as string);
    });
  }
};

const isWordFootnote = (el: Element): boolean => {
  const style = el.getAttribute('style');
  return style ? /mso-special-character:\s*footnote/i.test(style) : false;
};

// Helper to detect formatting spacers (Word artifacts)
const isFormattingSpacer = (el: Element): boolean => {
    const style = el.getAttribute('style') || '';
    return /mso-spacerun|mso-tab-count/i.test(style);
};

// Turn inner DOM nodes into string with <1> tags
const processNode = (node: Node, tagMap: TagMap): string => {
  if (!node) return '';

  if (node.nodeType === Node.TEXT_NODE) {
    let text = (node.textContent || '')
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    
    // Convert sequences of non-breaking spaces or multiple regular spaces into virtual tags
    return text.replace(/(\u00A0+)|( {2,})/g, (match) => {
        const id = globalTagIdCounter++;
        tagMap[id] = {
            id,
            tagName: 'w:s', // Virtual tag for whitespace/indentation
            attributes: {},
            type: TagType.SELF_CLOSING,
            textContent: match
        };
        return `<${id}/>`;
    });
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    const tagName = el.tagName.toLowerCase();
    const id = globalTagIdCounter++;
    const isVoid = [
        'br', 'img', 'hr', 'input', 'meta', 'link', 'wbr', 'source', 'track', 'area', 'embed', 'col'
    ].includes(tagName);
    
    const isFootnote = isWordFootnote(el);
    const isSpacer = isFormattingSpacer(el);
    const isSelfClosing = isVoid || isFootnote || isSpacer;
    
    tagMap[id] = {
      id,
      tagName: tagName,
      attributes: getAttributes(el),
      type: isSelfClosing ? TagType.SELF_CLOSING : TagType.OPEN_CLOSE,
      textContent: isSpacer ? (el.textContent || '') : undefined
    };

    if (isSelfClosing) {
      return `<${id}/>`;
    } else {
      let innerContent = '';
      node.childNodes.forEach(child => {
        innerContent += processNode(child, tagMap);
      });
      return `<${id}>${innerContent}</${id}>`;
    }
  }
  return '';
};

const isAtomicBlock = (tagName: string): boolean => {
  return [
    'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 
    'li', 'dt', 'dd', 'pre', 'blockquote', 'address',
    'table', 'caption', 'th', 'td', 'legend'
  ].includes(tagName);
};

const isContainer = (tagName: string): boolean => {
  return [
      'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'body', 'form', 
      'ul', 'ol', 'dl', 'tr', 'thead', 'tbody', 'tfoot', 
      'v:textbox', 'w:sdt', 'w:sdtcontent', 'div' // div is context dependent, but often a container
  ].includes(tagName);
};

interface BlockData {
    outerTagId: number | null; 
    innerHtml: string;
}

/**
 * Recursive function to flatten the DOM into a list of processable HTML blocks.
 */
const collectBlocks = (node: Node, blocks: BlockData[], tagMap: TagMap) => {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    const tagName = el.tagName.toLowerCase();

    // Special handling for divs: 
    // If a div contains block elements, treat it as a container. 
    // If it only contains inline elements, treat it as a block itself.
    if (tagName === 'div') {
       const children = Array.from(el.children);
       const hasBlockChildren = children.some(c => 
         isAtomicBlock(c.tagName.toLowerCase()) || 
         ['div', 'section', 'article', 'main', 'header', 'footer', 'ul', 'ol', 'table'].includes(c.tagName.toLowerCase())
       );
       
       if (hasBlockChildren) {
          node.childNodes.forEach(child => collectBlocks(child, blocks, tagMap));
          return;
       }
       
       // Fallthrough to Atomic Block logic for this div
    }
    
    // Explicit containers - dig deeper
    if (['section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'body', 'form', 'ul', 'ol', 'dl', 'tr', 'thead', 'tbody', 'tfoot', 'v:textbox', 'w:sdt', 'w:sdtcontent'].includes(tagName)) {
        node.childNodes.forEach(child => collectBlocks(child, blocks, tagMap));
        return;
    }

    if (isAtomicBlock(tagName) || tagName === 'div') {
      const id = globalTagIdCounter++;
      tagMap[id] = {
        id,
        tagName: tagName,
        attributes: getAttributes(el),
        type: TagType.OPEN_CLOSE
      };

      let innerContent = '';
      node.childNodes.forEach(child => {
        innerContent += processNode(child, tagMap);
      });
      
      blocks.push({ outerTagId: id, innerHtml: innerContent });
      return;
    }
  }

  // Loose text or unhandled elements (like spans at root level of body)
  if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
     const text = processNode(node, tagMap);
     if (text.trim()) blocks.push({ outerTagId: null, innerHtml: text });
  } else if (node.nodeType === Node.ELEMENT_NODE) {
      // If we are here, it's an element that isn't a container and isn't an atomic block (e.g. a loose <span> or <b>)
      // We shouldn't recurse here if we want to treat it as content, but if it's not wrapped in a block, we wrap it.
      const el = node as Element;
      // Skip if it's a structural tag we might have missed in recursion
      if (!isContainer(el.tagName.toLowerCase()) && !isAtomicBlock(el.tagName.toLowerCase())) {
          const text = processNode(node, tagMap);
          if (text.trim()) blocks.push({ outerTagId: null, innerHtml: text });
      }
  }
};

interface RawSegment {
    blockId: string;
    html: string;
    tagMap: TagMap;
    outerTagId: number | null;
}

const parseToRawSegments = (htmlContent: string): RawSegment[] => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlContent, 'text/html');
  
  const toRemove = doc.querySelectorAll('script, style, noscript, svg, head, meta, link, title');
  toRemove.forEach(el => el.remove());

  globalTagIdCounter = 1;
  const tagMap: TagMap = {};
  
  const rawBlocks: BlockData[] = [];
  if (doc.body) {
     collectBlocks(doc.body, rawBlocks, tagMap);
  }

  // Post-process: Treat blocks as segments directly (Paragraph mode)
  const segments: RawSegment[] = [];
  
  rawBlocks.forEach(block => {
      // Skip empty blocks
      if (!block.innerHtml.trim()) return;

      segments.push({
          blockId: block.outerTagId ? `block-${block.outerTagId}` : `orphan-${Math.random().toString(36).substr(2,9)}`,
          html: block.innerHtml,
          tagMap: { ...tagMap }, // Pass full reference
          outerTagId: block.outerTagId
      });
  });

  return segments;
};

/**
 * MAIN PARSER
 * Aligns two files: Source and MT (Target)
 */
export const parseAndAlignFiles = (sourceContent: string, mtContent: string): Segment[] => {
    // Safety check
    if (!sourceContent) sourceContent = "";
    if (!mtContent) mtContent = "";

    const sourceRaw = parseToRawSegments(sourceContent);
    const mtRaw = parseToRawSegments(mtContent);

    // Naive alignment by index. 
    const count = Math.max(sourceRaw.length, mtRaw.length);
    const segments: Segment[] = [];

    for (let i = 0; i < count; i++) {
        const src = sourceRaw[i];
        const mt = mtRaw[i];

        const base = mt || src; 
        
        if (!base || !base.html || !base.html.trim()) continue;

        segments.push({
            id: Math.random().toString(36).substr(2, 9),
            blockId: base.blockId,
            
            sourceHtml: src ? src.html : '',
            sourceTagMap: src ? src.tagMap : {},

            mtHtml: mt ? mt.html : '',
            targetHtml: '', 
            tagMap: base.tagMap, 

            isLocked: false,
            status: 'new',
            originalElementInfo: {
                tagName: base.outerTagId ? base.tagMap[base.outerTagId].tagName : 'span',
                attributes: base.outerTagId ? (base.tagMap[base.outerTagId].attributes as Record<string,string>) : {},
                isBlock: true
            }
        });
    }

    return segments;
};

// Kept for backward compat if needed, but we mainly use parseAndAlignFiles now
export const parseHtmlFile = (htmlContent: string): Segment[] => {
    return parseAndAlignFiles(htmlContent, htmlContent); // Self-alignment
};

const isStructuralTag = (tagName: string) => {
  return ['table', 'thead', 'tbody', 'tfoot', 'tr', 'ul', 'ol', 'dl', 'select', 'optgroup'].includes(tagName);
};

export const reconstructSegment = (textWithTags: string, tagMap: TagMap): Node[] => {
  let tempHtml = textWithTags || "";
  
  tempHtml = tempHtml.replace(/<\s*(\d+)\s*\/>/g, '<span data-restore-id="$1" data-type="self"></span>');
  tempHtml = tempHtml.replace(/<\s*(\d+)\s*>/g, '<span data-restore-id="$1" data-type="open">');
  tempHtml = tempHtml.replace(/<\/\s*(\d+)\s*>/g, '</span>');

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${tempHtml}</body>`, 'text/html');
  
  const reconstructNode = (node: Node): Node | null => {
      if (node.nodeType === Node.TEXT_NODE) {
          return document.createTextNode(node.textContent || '');
      }
      
      if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          const restoreId = el.getAttribute('data-restore-id');
          
          if (restoreId) {
              const id = parseInt(restoreId, 10);
              const tagDef = tagMap[id];
              
              if (!tagDef) return document.createTextNode(el.textContent || '');
              
              // Handle Virtual Whitespace Tags
              if (tagDef.tagName === 'w:s' && tagDef.textContent) {
                  return document.createTextNode(tagDef.textContent);
              }

              const newEl = document.createElement(tagDef.tagName);
              applyAttributes(newEl, tagDef.attributes);
              
              // If it's a formatting spacer element (e.g. spacerun) with preserved content
              if (tagDef.textContent) {
                  newEl.textContent = tagDef.textContent;
              } else {
                  node.childNodes.forEach(child => {
                      const processedChild = reconstructNode(child);
                      if (processedChild) {
                          if (processedChild.nodeType === Node.TEXT_NODE && isStructuralTag(tagDef.tagName)) {
                               if (!processedChild.textContent?.trim()) return; 
                          }
                          newEl.appendChild(processedChild);
                      }
                  });
              }
              
              return newEl;
          } else {
             // Handle manually added formatting tags (bold/italic from markdown conversion)
             const tagName = el.tagName.toLowerCase();
             if (['b', 'strong', 'i', 'em', 'u'].includes(tagName)) {
                 const newEl = document.createElement(tagName);
                 node.childNodes.forEach(child => {
                     const processedChild = reconstructNode(child);
                     if (processedChild) newEl.appendChild(processedChild);
                 });
                 return newEl;
             }

             const frag = document.createDocumentFragment();
             node.childNodes.forEach(child => {
                 const processedChild = reconstructNode(child);
                 if (processedChild) frag.appendChild(processedChild);
             });
             return frag;
          }
      }
      return null;
  };

  const resultNodes: Node[] = [];
  if (doc.body) {
    doc.body.childNodes.forEach(child => {
        const res = reconstructNode(child);
        if (res) resultNodes.push(res);
    });
  }
  
  return resultNodes;
};

export const stripInternalTags = (textWithTags: string): string => {
  if (!textWithTags) return "";
  return textWithTags.replace(/<\/?\s*\d+\s*\/?>/g, ' ').replace(/\s+/g, ' ').trim();
};

export const generateExportFile = (originalHtml: string, segments: Segment[]): string => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(originalHtml || "", 'text/html');
    
    // Encoding preservation
    const metas = doc.getElementsByTagName('meta');
    let charsetUpdated = false;

    for (let i = 0; i < metas.length; i++) {
        const meta = metas[i];
        if (meta.getAttribute('charset')) {
            meta.setAttribute('charset', 'UTF-8');
            charsetUpdated = true;
        }
    }

    if (!charsetUpdated) {
        const head = doc.head || doc.getElementsByTagName('head')[0];
        if (head) {
            const meta = doc.createElement('meta');
            meta.setAttribute('charset', 'UTF-8');
            if (head.firstChild) head.insertBefore(meta, head.firstChild);
            else head.appendChild(meta);
        }
    }

    if (doc.body) {
        doc.body.innerHTML = '';
        
        const blocks: Record<string, Segment[]> = {};
        const blockOrder: string[] = [];

        segments.forEach(seg => {
            if (!blocks[seg.blockId]) {
                blocks[seg.blockId] = [];
                blockOrder.push(seg.blockId);
            }
            blocks[seg.blockId].push(seg);
        });

        blockOrder.forEach(blockId => {
            const blockSegments = blocks[blockId];
            if (!blockSegments.length) return;

            const firstSeg = blockSegments[0];
            let fullTargetHtml = '';
            
            blockSegments.forEach((seg, idx) => {
                const isValidStatus = seg.status === 'approved' || seg.status === 'translated';
                const text = (isValidStatus && seg.targetHtml && seg.targetHtml.trim()) 
                   ? seg.targetHtml 
                   : seg.mtHtml; // Fallback to MT if not translated/approved
                
                fullTargetHtml += text;
                // Auto-spacing check: if current segment doesn't end with space, and it's not the last one
                if (idx < blockSegments.length - 1 && !text.match(/\s$/)) {
                     // We trust the splitter to attach spacing to segments, but as a safety for manual edits:
                     fullTargetHtml += ' ';
                }
            });

            let contentNodes: Node[] = [];
            try {
               contentNodes = reconstructSegment(fullTargetHtml, firstSeg.tagMap);
            } catch (e) {
               console.error(`Error reconstructing block ${blockId}`, e);
            }

            if (firstSeg.originalElementInfo.isBlock && firstSeg.originalElementInfo.tagName !== 'span') {
                const wrapper = doc.createElement(firstSeg.originalElementInfo.tagName);
                Object.entries(firstSeg.originalElementInfo.attributes).forEach(([k, v]) => {
                    wrapper.setAttribute(k, v);
                });
                contentNodes.forEach(n => wrapper.appendChild(n));
                doc.body.appendChild(wrapper);
            } else {
                contentNodes.forEach(n => doc.body.appendChild(n));
            }
        });
    }

    return doc.documentElement.outerHTML;
};
