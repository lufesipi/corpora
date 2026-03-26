import { GoogleGenAI, GenerateContentResponse, Type } from "@google/genai";
import { Segment, SentenceAnalysis } from "../types";
import { stripInternalTags } from "../utils/htmlProcessor";

// Declare global variable for the script-loaded library
declare var mammoth: any;

const getClient = () => {
  return new GoogleGenAI({ apiKey: process.env.API_KEY });
};

const SAFETY_SETTINGS: any[] = [
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
];

export const convertDocxToHtml = async (docxBase64: string): Promise<string> => {
    // 1. Decode Base64 to ArrayBuffer (Mammoth requires ArrayBuffer)
    // Remove Data URL prefix if present (e.g., data:application/vnd.openxml...;base64,)
    const base64Data = docxBase64.replace(/^data:.*;base64,/, '');
    
    const binaryString = window.atob(base64Data);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    const arrayBuffer = bytes.buffer;

    // 2. Convert using Mammoth
    try {
        const result = await mammoth.convertToHtml({ arrayBuffer: arrayBuffer });
        return result.value; // The generated HTML
    } catch (error) {
        console.error("Mammoth conversion failed:", error);
        throw new Error("Failed to convert Word document.");
    }
};

export const convertPdfToHtml = async (pdfBase64: string): Promise<string> => {
    const ai = getClient();
    
    // Strip data url prefix if present
    const base64Data = pdfBase64.replace(/^data:application\/pdf;base64,/, '');

    const prompt = `You are a high-fidelity document converter. 
    Convert the following PDF content into semantic, clean HTML.
    
    Requirements:
    1. Preserve all text content, paragraphs, headers, and lists exactly as they appear.
    2. Maintain the structure (h1, h2, p, ul, table, etc.).
    3. Do NOT include <head>, <script>, or <style> tags. 
    4. Return ONLY the HTML body content (children of the body).
    5. Do not add any markdown formatting blocks (like \`\`\`html). Just return the raw HTML string.
    `;

    // Use gemini-3-flash-preview as recommended for basic text tasks/conversion
    const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: {
            parts: [
                { inlineData: { mimeType: 'application/pdf', data: base64Data } },
                { text: prompt }
            ]
        },
        config: {
            safetySettings: SAFETY_SETTINGS,
            temperature: 0,
        }
    }) as GenerateContentResponse;

    let html = response.text || '';
    
    // Cleanup any markdown blocks if the model adds them despite instructions
    html = html.replace(/```html/g, '').replace(/```/g, '').trim();
    
    return html;
};

interface TranslationResult {
  rewriting: string;
  analysis: SentenceAnalysis[];
}

export const translateSegment = async (
  segment: Segment, 
  previousContext: string,
  nextContext: string,
  sourceLang: string, 
  targetLang: string,
  mode: 'translation' | 'revision'
): Promise<TranslationResult> => {
  try {
    const originalHtml = segment.mtHtml;

    if (!originalHtml || !originalHtml.trim()) return { rewriting: "", analysis: [] };
    
    // Ignore if just numbers or punctuation
    if (/^[\d.,\s]*\d[\d.,\s]*$/.test(originalHtml.replace(/<\/?\d+>/g, ''))) {
      return { rewriting: originalHtml, analysis: [] }; 
    }

    const ai = getClient();
    const cleanSourceText = stripInternalTags(originalHtml);
    const hasTags = /<\/?\s*\d+\s*\/?>/.test(originalHtml);

    let textToRefine = cleanSourceText;
    let preTranslationAnalysis = "";

    // --- STAGE 0: PRELIMINARY TRANSLATION (Only if Translation Mode) ---
    if (mode === 'translation') {
        const promptStage0 = `Translate the following text into ${targetLang}. Output only the translated text, no explanations. Text: "${cleanSourceText}"`;
        
        const response0 = await ai.models.generateContent({
            model: 'gemini-3-flash-preview',
            contents: promptStage0,
            config: {
                safetySettings: SAFETY_SETTINGS,
                temperature: 0.1,
                topP: 0.95,
            }
        }) as GenerateContentResponse;

        if (response0.text) {
            textToRefine = response0.text.trim();
            preTranslationAnalysis = `Preliminary translation performed.`;
        } else {
            throw new Error("Preliminary translation failed.");
        }
    }

    // --- STAGE 1: AUDIT & REFINEMENT ---
    
    let promptStage1 = textToRefine;
    let systemInstruction = "";
    let responseSchema: any = {};

    if (mode === 'translation') {
        promptStage1 = `Provide a translationese-free translation into ${targetLang}: ${textToRefine}`;
        systemInstruction = "No intro, no explanations.";
        responseSchema = {
            type: Type.OBJECT,
            properties: {
              Rating: { type: Type.INTEGER },
              Explanation: { type: Type.STRING },
              "1000_version": { type: Type.STRING }
            },
            required: ["Rating", "Explanation", "1000_version"]
        };
    } else {
        // Revision Mode
        systemInstruction = "Repeat the text but correcting all the awkward parts.";
        responseSchema = {
            type: Type.OBJECT,
            properties: {
              chain_of_thought: { type: Type.STRING },
              text: { type: Type.STRING }
            },
            required: ["chain_of_thought", "text"]
        };
    }

    const response1 = await ai.models.generateContent({
      model: 'gemini-3.1-pro-preview',
      contents: promptStage1,
      config: {
        safetySettings: SAFETY_SETTINGS,
        temperature: 0,
        topP: 0,
        systemInstruction: systemInstruction,
        thinkingConfig: {
          thinkingBudget: 32768, 
        },
        responseMimeType: 'application/json',
        responseSchema: responseSchema
      }
    }) as GenerateContentResponse;

    if (!response1.text) {
      throw new Error("Stage 1 returned empty response.");
    }

    let rewrittenCleanText = "";
    let rationale = "";
    let rating: number | undefined = undefined;
    let explanation: string | undefined = undefined;

    try {
        const json = JSON.parse(response1.text);
        
        if (mode === 'translation') {
            rewrittenCleanText = json["1000_version"];
            rating = json.Rating;
            explanation = json.Explanation;
            rationale = `Rating: ${json.Rating}/1000. ${json.Explanation}`;
        } else {
            rewrittenCleanText = json.text;
            explanation = json.chain_of_thought;
            rationale = json.chain_of_thought;
        }
    } catch(e) {
        console.error("Stage 1: Failed to parse JSON", e);
        rewrittenCleanText = response1.text;
        rationale = "Revision applied (Parse Error)";
    }

    let finalHtml = rewrittenCleanText;

    // --- STAGE 2: TAG PROJECTION ---
    if (hasTags) {
        const promptStage2 = `
        You are an intelligent HTML structure alignment assistant.

        TASK:
        Project the formatting tags from the "Original HTML" onto the "Rewritten Text".

        INPUTS:
        1. Original HTML (with tags like <1>, </1>): "${originalHtml}"
        2. Rewritten Text (Clean text): "${rewrittenCleanText}"

        CONTEXT:
        The "Rewritten Text" is a high-quality ${mode === 'translation' ? 'translation' : 'revision'} of the content in "Original HTML". 
        The wording and structure may have changed significantly to suit ${mode === 'translation' ? targetLang : 'the context'}.

        CRITICAL RULES:
        1. TEXT FIDELITY: The text content of your output MUST be identical to "Rewritten Text". Do not add, remove, or change words.
        2. TAG PRESERVATION: **ALL** tags from "Original HTML" MUST be present in the output. Do not delete any tags.
        
        INSTRUCTIONS for Tag Placement:
        - **Equivalence**: If a tagged phrase in the original corresponds to a phrase in the rewritten text, wrap the new phrase with the same tag.
        - **Displacement**: If the specific content wrapped by a tag was removed or radically changed, you must still preserve the tag. Place it around the nearest logical word, punctuation, or as an empty pair (e.g., <1></1>) at the location where the content used to be or where it makes grammatical sense in the new language.
        - **Self-Closing Tags**: Keep tags like <1/> or <2/> in their relative logical positions.
        - **Nesting**: Maintain the original nesting hierarchy where possible.

        OUTPUT:
        Return the final string in the 'final_html' field.
        `;

        const response2 = await ai.models.generateContent({
          model: 'gemini-3-flash-preview',
          contents: promptStage2,
          config: {
            safetySettings: SAFETY_SETTINGS,
            temperature: 0,
            topP: 0,
            thinkingConfig: {
              thinkingBudget: 0, 
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                final_html: {
                  type: Type.STRING,
                },
              },
              required: ['final_html'],
            },
          }
        }) as GenerateContentResponse;

        if (response2.text) {
          try {
              const json2 = JSON.parse(response2.text);
              finalHtml = json2.final_html;
          } catch (e) {
              console.warn("Stage 2 parsing failed, using Stage 1 text");
          }
        }
    }

    const analysis: SentenceAnalysis[] = [{
        sourceText: originalHtml,
        rewriting: finalHtml,
        rationale: rationale,
        rating: rating,
        explanation: explanation,
        understanding: mode === 'translation' ? "Translation + Audit" : "Collocation Analysis",
        textWithoutTags: rewrittenCleanText
    }];

    return { 
      rewriting: finalHtml,
      analysis: analysis
    };

  } catch (error) {
    console.error("Erro no processamento do segmento " + segment.id, error);
    throw error;
  }
};