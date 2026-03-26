
export enum TagType {
  OPEN_CLOSE = 'OPEN_CLOSE',
  SELF_CLOSING = 'SELF_CLOSING'
}

export interface TagDefinition {
  id: number;
  tagName: string;
  attributes: NamedNodeMap | Record<string, string>;
  type: TagType;
  originalOuterHTML?: string; // Debugging
  textContent?: string; // For virtual tags (spacers) or preserved content
}

export interface TagMap {
  [key: number]: TagDefinition;
}

export interface SentenceAnalysis {
  sourceText: string;
  rewriting: string;
  rationale: string;
  rating?: number;
  explanation?: string;
  understanding?: string;
  textWithoutTags?: string;
}

export interface Segment {
  id: string;
  blockId: string;
  
  // Column 1: Source File Content
  sourceHtml: string; 
  sourceTagMap: TagMap;

  // Column 2: Machine Translation / Initial Translation File Content
  mtHtml: string;
  
  // Column 3: Final Editable Output (MTPE)
  targetHtml: string;
  tagMap: TagMap; // Corresponds to mtHtml and targetHtml

  // Analysis Data
  analysis?: SentenceAnalysis[];

  isLocked: boolean;
  status: 'new' | 'draft' | 'translated' | 'approved' | 'error';
  errorMessage?: string;
  originalElementInfo: {
    tagName: string;
    attributes: Record<string, string>;
    isBlock: boolean;
  };
}

export interface TranslationProject {
  filename: string;
  segments: Segment[];
}