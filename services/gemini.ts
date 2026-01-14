
import { GoogleGenAI, Type, Modality } from "@google/genai";
import { TranscriptSegment, VoiceName } from "../types";

const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

/**
 * Custom error handler to extract meaningful messages from Gemini API responses
 */
const handleApiError = (error: any, context: string) => {
  console.error(`Gemini API Error [${context}]:`, error);
  
  // Extract specific messages if they exist in the error object
  const message = error?.message || "Unknown API error";
  
  if (message.includes("401") || message.includes("API_KEY_INVALID")) {
    throw new Error(`Invalid API Key. Please check your environment configuration.`);
  }
  if (message.includes("429") || message.includes("QUOTA_EXCEEDED")) {
    throw new Error(`Rate limit exceeded. Too many requests to ${context}. Please wait a moment.`);
  }
  if (message.includes("503") || message.includes("SERVICE_UNAVAILABLE")) {
    throw new Error(`The AI service is currently overloaded or unavailable. Retrying might help.`);
  }
  if (message.includes("SAFETY")) {
    throw new Error(`The content was flagged by the safety filters. We couldn't process this ${context} request.`);
  }
  
  throw new Error(`${context} failed: ${message}`);
};

export const transcribeAudio = async (base64Data: string, mimeType: string): Promise<TranscriptSegment[]> => {
  try {
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: [
        {
          inlineData: {
            data: base64Data,
            mimeType: mimeType,
          },
        },
        {
          text: `Transcribe the audio from this file. Return the result strictly as a JSON array of segments. 
                 Each segment MUST have "id" (string), "start" (number in seconds), "end" (number in seconds), and "text" (string).
                 Focus on accuracy and clear timestamp boundaries.`
        }
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              start: { type: Type.NUMBER },
              end: { type: Type.NUMBER },
              text: { type: Type.STRING }
            },
            required: ["id", "start", "end", "text"]
          }
        }
      }
    });

    if (!response.text) {
      throw new Error("Empty response from transcription model.");
    }

    return JSON.parse(response.text);
  } catch (error) {
    return handleApiError(error, "Transcription");
  }
};

export const translateTranscript = async (segments: TranscriptSegment[], targetLanguage: string): Promise<TranscriptSegment[]> => {
  try {
    const ai = getAI();
    const prompt = `Translate the following transcription segments into ${targetLanguage}. 
                    Maintain the JSON structure exactly. Do not change the start or end times.
                    
                    Segments: ${JSON.stringify(segments)}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              start: { type: Type.NUMBER },
              end: { type: Type.NUMBER },
              text: { type: Type.STRING }
            },
            required: ["id", "start", "end", "text"]
          }
        }
      }
    });

    if (!response.text) {
      throw new Error("Empty response from translation model.");
    }

    return JSON.parse(response.text);
  } catch (error) {
    return handleApiError(error, "Translation");
  }
};

export const generateTTS = async (text: string, voice: VoiceName): Promise<string> => {
  try {
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      // Check if candidate was blocked
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason === 'SAFETY' || finishReason === 'OTHER') {
        throw new Error(`TTS generation was blocked. Reason: ${finishReason}`);
      }
      throw new Error("Failed to extract audio data from TTS response.");
    }
    return base64Audio;
  } catch (error) {
    return handleApiError(error, "Voice Synthesis (TTS)");
  }
};
