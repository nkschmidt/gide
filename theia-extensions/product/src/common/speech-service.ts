export const SpeechServicePath = '/services/governed-speech';
export const SpeechService = Symbol('SpeechService');
export type SpeechModelId = 'parakeet-v3-q8';
export const speechLanguages = ['auto'] as const;
export type SpeechLanguage = typeof speechLanguages[number];
export interface SpeechPreferences { model: SpeechModelId; language: SpeechLanguage; }
export interface SpeechStatus extends SpeechPreferences {
    state: 'checking' | 'downloading' | 'ready' | 'error';
    phase: string; completed: number; total: number; error?: string;
    revision: string;
    models: { id: SpeechModelId; name: string; bytes: number }[];
}
export interface SpeechWord { text: string; start: number; end: number; confidence: number; }
export interface SpeechResult { text: string; words: SpeechWord[]; }
/** Audio goes only to the connected IDE's native local recognition process. */
export interface SpeechService {
    prepareRecognition(): Promise<void>;
    recognize(requestId: string, pcm: string): Promise<SpeechResult>;
    cancelRecognition(requestId: string): Promise<void>;
    status(): Promise<SpeechStatus>;
    save(preferences: SpeechPreferences): Promise<SpeechStatus>;
    retry(): Promise<SpeechStatus>;
}
