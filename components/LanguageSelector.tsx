
import React, { useState } from 'react';
import { SUPPORTED_LANGUAGES, VoiceName } from '../types';
import { generateTTS } from '../services/gemini';
import { decodeBase64Audio, decodeAudioBuffer } from '../utils/helpers';
import { PlayIcon, SpeakerWaveIcon } from '@heroicons/react/24/outline';

interface LanguageSelectorProps {
  selectedLang: string;
  onLangChange: (lang: string) => void;
  selectedVoice: VoiceName;
  onVoiceChange: (voice: VoiceName) => void;
  disabled?: boolean;
}

const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  selectedLang,
  onLangChange,
  selectedVoice,
  onVoiceChange,
  disabled
}) => {
  const [isPreviewing, setIsPreviewing] = useState(false);

  const handlePreviewVoice = async () => {
    if (isPreviewing || disabled) return;
    
    setIsPreviewing(true);
    try {
      const previewText = `This is a preview of the ${selectedVoice} voice.`;
      const base64Audio = await generateTTS(previewText, selectedVoice);
      
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const data = decodeBase64Audio(base64Audio);
      const buffer = await decodeAudioBuffer(data, audioCtx);
      
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);
      source.onended = () => {
        setIsPreviewing(false);
        audioCtx.close();
      };
      source.start(0);
    } catch (error) {
      console.error("Voice preview failed:", error);
      setIsPreviewing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-white p-6 rounded-2xl shadow-sm border border-slate-100">
      <div className="space-y-2">
        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">Target Language</label>
        <select
          value={selectedLang}
          onChange={(e) => onLangChange(e.target.value)}
          disabled={disabled}
          className="w-full rounded-xl border-slate-200 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-3 border bg-slate-50 disabled:opacity-50 transition-all text-sm font-medium"
        >
          {SUPPORTED_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.name}>
              {lang.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">Voice Profile</label>
        <div className="flex gap-2">
          <select
            value={selectedVoice}
            onChange={(e) => onVoiceChange(e.target.value as VoiceName)}
            disabled={disabled}
            className="flex-1 rounded-xl border-slate-200 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 p-3 border bg-slate-50 disabled:opacity-50 transition-all text-sm font-medium"
          >
            {Object.values(VoiceName).map((voice) => (
              <option key={voice} value={voice}>
                {voice}
              </option>
            ))}
          </select>
          <button
            onClick={handlePreviewVoice}
            disabled={disabled || isPreviewing}
            className="px-4 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100 hover:bg-indigo-100 transition-colors disabled:opacity-50 flex items-center justify-center min-w-[50px] shadow-sm active:scale-95"
            title="Preview Selected Voice"
          >
            {isPreviewing ? (
              <div className="w-5 h-5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            ) : (
              <PlayIcon className="w-5 h-5 fill-current" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default LanguageSelector;
