
import React, { useState, useRef, useEffect } from 'react';
import { 
  TranscriptSegment, 
  ProcessingState, 
  VoiceName, 
  SUPPORTED_LANGUAGES 
} from './types';
import { 
  transcribeAudio, 
  translateTranscript, 
  generateTTS 
} from './services/gemini';
import { 
  fileToBase64, 
  generateSRT, 
  downloadFile, 
  decodeBase64Audio, 
  decodeAudioBuffer,
  createWavBlob,
  formatTime
} from './utils/helpers';
import LanguageSelector from './components/LanguageSelector';
import { 
  CloudArrowUpIcon, 
  LanguageIcon, 
  MicrophoneIcon, 
  SpeakerWaveIcon, 
  ArrowDownTrayIcon,
  PlayIcon,
  PauseIcon,
  ArrowPathIcon,
  ExclamationTriangleIcon,
  SpeakerXMarkIcon,
  StopIcon
} from '@heroicons/react/24/outline';

const App: React.FC = () => {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [sourceSegments, setSourceSegments] = useState<TranscriptSegment[]>([]);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [targetLang, setTargetLang] = useState<string>(SUPPORTED_LANGUAGES[0].name);
  const [selectedVoice, setSelectedVoice] = useState<VoiceName>(VoiceName.ZEPHYR);
  const [processing, setProcessing] = useState<ProcessingState>({ status: 'idle', progress: 0 });
  const [currentTime, setCurrentTime] = useState(0);
  const [dubbedAudio, setDubbedAudio] = useState<string | null>(null);
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [volume, setVolume] = useState(1.0);
  
  // Audio Playback States
  const [audioPosition, setAudioPosition] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  
  // Refs for tracking position without re-renders
  const audioStartTimeRef = useRef<number>(0);
  const audioOffsetRef = useRef<number>(0);
  const requestRef = useRef<number>(null);

  // Sync volume with GainNode
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      const now = audioCtxRef.current.currentTime;
      gainNodeRef.current.gain.setTargetAtTime(volume, now, 0.02);
    }
  }, [volume]);

  // Track progress loop
  const updateProgress = () => {
    if (isAudioPlaying && audioCtxRef.current) {
      const elapsed = audioCtxRef.current.currentTime - audioStartTimeRef.current;
      const newPos = Math.min(audioOffsetRef.current + elapsed, audioDuration);
      setAudioPosition(newPos);
      
      if (newPos < audioDuration) {
        requestRef.current = requestAnimationFrame(updateProgress);
      } else {
        setIsAudioPlaying(false);
      }
    }
  };

  useEffect(() => {
    if (isAudioPlaying) {
      requestRef.current = requestAnimationFrame(updateProgress);
    } else if (requestRef.current) {
      cancelAnimationFrame(requestRef.current);
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [isAudioPlaying]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopAudio();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close();
      }
    };
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setVideoFile(file);
      setVideoUrl(URL.createObjectURL(file));
      resetState();
    }
  };

  const stopAudio = () => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.onended = null;
        audioSourceRef.current.stop();
      } catch (e) {}
      audioSourceRef.current = null;
    }
    setIsAudioPlaying(false);
    setAudioPosition(0);
    audioOffsetRef.current = 0;
  };

  const pauseAudio = () => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.onended = null;
        audioSourceRef.current.stop();
      } catch (e) {}
      audioSourceRef.current = null;
    }
    setIsAudioPlaying(false);
  };

  const resetState = () => {
    stopAudio();
    setSegments([]);
    setSourceSegments([]);
    setDubbedAudio(null);
    setAudioDuration(0);
    setAudioPosition(0);
    setProcessing({ status: 'idle', progress: 0 });
    setShowErrorDetails(false);
  };

  const runTranscription = async (file: File) => {
    setProcessing({ status: 'transcribing', progress: 20 });
    const base64 = await fileToBase64(file);
    const result = await transcribeAudio(base64, file.type);
    setSourceSegments(result);
    setSegments(result);
    return result;
  };

  const runTranslation = async (inputSegments: TranscriptSegment[]) => {
    setProcessing({ status: 'translating', progress: 50 });
    const result = await translateTranscript(inputSegments, targetLang);
    setSegments(result);
    return result;
  };

  const runDubbing = async (inputSegments: TranscriptSegment[]) => {
    setProcessing({ status: 'dubbing', progress: 80 });
    const fullText = inputSegments.map(s => s.text).join(' ');
    const audioBase64 = await generateTTS(fullText, selectedVoice);
    setDubbedAudio(audioBase64);
    return audioBase64;
  };

  const processVideo = async (resumeFrom?: 'translation' | 'dubbing') => {
    if (!videoFile) return;
    setShowErrorDetails(false);
    stopAudio();

    try {
      let currentSourceSegs = sourceSegments;
      let currentTranslatedSegs = segments;

      if (!resumeFrom) {
        currentSourceSegs = await runTranscription(videoFile);
      }

      if (!resumeFrom || resumeFrom === 'translation') {
        currentTranslatedSegs = await runTranslation(currentSourceSegs);
      }

      if (!resumeFrom || resumeFrom === 'translation' || resumeFrom === 'dubbing') {
        await runDubbing(currentTranslatedSegs);
      }

      setProcessing({ status: 'completed', progress: 100 });
    } catch (err: any) {
      console.error("Processing error:", err);
      let failedStep: ProcessingState['failedStep'] = 'transcription';
      if (sourceSegments.length > 0) failedStep = 'translation';
      if (processing.status === 'dubbing' || resumeFrom === 'dubbing') failedStep = 'dubbing';

      setProcessing({ 
        status: 'error', 
        progress: processing.progress, 
        error: err.message || "An unidentified error occurred.",
        failedStep 
      });
    }
  };

  const handleRetry = () => {
    if (processing.failedStep === 'transcription') processVideo();
    else if (processing.failedStep === 'translation') processVideo('translation');
    else processVideo('dubbing');
  };

  const initAudioContext = () => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      gainNodeRef.current = audioCtxRef.current.createGain();
      gainNodeRef.current.connect(audioCtxRef.current.destination);
    }
    return audioCtxRef.current;
  };

  const startDubbedAudio = async (offset: number = 0) => {
    if (!dubbedAudio) return;
    
    const ctx = initAudioContext();
    
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.onended = null;
        audioSourceRef.current.stop();
      } catch (e) {}
      audioSourceRef.current = null;
    }

    try {
      const data = decodeBase64Audio(dubbedAudio);
      const buffer = await decodeAudioBuffer(data, ctx);
      
      setAudioDuration(buffer.duration);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gainNodeRef.current!);
      
      source.onended = () => {
        setIsAudioPlaying(false);
        audioSourceRef.current = null;
        // If reached exact end, reset position
        if (Math.abs(audioPosition - buffer.duration) < 0.1) {
          setAudioPosition(0);
          audioOffsetRef.current = 0;
        }
      };

      if (ctx.state === 'suspended') await ctx.resume();
      
      const startOffset = offset >= buffer.duration ? 0 : offset;
      source.start(0, startOffset);
      audioSourceRef.current = source;
      audioStartTimeRef.current = ctx.currentTime;
      audioOffsetRef.current = startOffset;
      setAudioPosition(startOffset);
      setIsAudioPlaying(true);
    } catch (err) {
      console.error("Audio playback failed:", err);
      setIsAudioPlaying(false);
    }
  };

  const togglePlayback = () => {
    if (isAudioPlaying) {
      pauseAudio();
    } else {
      startDubbedAudio(audioPosition);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newPos = parseFloat(e.target.value);
    setAudioPosition(newPos);
    if (isAudioPlaying) {
      startDubbedAudio(newPos);
    }
  };

  const downloadTranscript = () => {
    const srt = generateSRT(segments);
    downloadFile(srt, 'transcript.srt', 'text/plain');
  };

  const downloadAudio = () => {
    if (!dubbedAudio) return;
    const data = decodeBase64Audio(dubbedAudio);
    const wavBlob = createWavBlob(data);
    downloadFile(wavBlob, 'dubbed_audio.wav', 'audio/wav');
  };

  const formatAudioTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 md:p-8">
      <header className="max-w-6xl mx-auto mb-10 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
            <LanguageIcon className="w-8 h-8 text-indigo-600" />
            GlobalTranscribe <span className="text-indigo-600">AI</span>
          </h1>
          <p className="text-slate-500 mt-1">Advanced Video Dubbing & Multi-speed Transcription</p>
        </div>
      </header>

      <main className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Video and Settings */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white rounded-3xl p-4 shadow-sm border border-slate-200">
            {!videoUrl ? (
              <div className="border-2 border-dashed border-slate-200 rounded-2xl p-16 bg-slate-50 text-center hover:border-indigo-300 transition-colors group">
                <CloudArrowUpIcon className="w-16 h-16 text-slate-300 mx-auto mb-4 group-hover:text-indigo-400 transition-colors" />
                <label className="cursor-pointer">
                  <span className="bg-indigo-600 text-white px-8 py-3 rounded-xl font-bold hover:bg-indigo-700 transition-all inline-block shadow-md active:scale-95">
                    Select Video File
                  </span>
                  <input type="file" className="hidden" accept="video/*" onChange={handleFileChange} />
                </label>
                <p className="mt-4 text-slate-400 text-sm font-medium">MP4, MOV or WebM</p>
              </div>
            ) : (
              <div className="bg-black rounded-2xl overflow-hidden shadow-2xl aspect-video relative group border border-slate-200">
                <video 
                  ref={videoRef}
                  src={videoUrl} 
                  className="w-full h-full" 
                  controls 
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                />
                <button 
                  onClick={() => { setVideoUrl(''); setVideoFile(null); resetState(); }}
                  className="absolute top-4 right-4 bg-white/20 hover:bg-white/40 backdrop-blur-md text-white p-2 rounded-full transition-all opacity-0 group-hover:opacity-100"
                  title="Remove Video"
                >
                  <ArrowPathIcon className="w-5 h-5" />
                </button>
              </div>
            )}
          </div>

          <LanguageSelector 
            selectedLang={targetLang}
            onLangChange={setTargetLang}
            selectedVoice={selectedVoice}
            onVoiceChange={setSelectedVoice}
            disabled={processing.status !== 'idle' && processing.status !== 'completed' && processing.status !== 'error'}
          />

          <div className="flex flex-col gap-4">
            <button
              onClick={() => processVideo()}
              disabled={!videoFile || (processing.status !== 'idle' && processing.status !== 'completed' && processing.status !== 'error')}
              className="w-full bg-indigo-600 text-white py-4 rounded-2xl font-bold hover:bg-indigo-700 disabled:bg-slate-300 transition-all shadow-lg flex items-center justify-center gap-3 active:scale-[0.99]"
            >
              {processing.status === 'idle' || processing.status === 'completed' || processing.status === 'error' ? (
                <>
                  <MicrophoneIcon className="w-6 h-6" />
                  {processing.status === 'completed' ? 'Restart Dubbing' : 'Generate Global Dubbing'}
                </>
              ) : (
                <>
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  {processing.status.toUpperCase()}...
                </>
              )}
            </button>

            {processing.status === 'error' && (
              <div className="bg-red-50 border border-red-200 rounded-2xl overflow-hidden animate-in fade-in slide-in-from-top-2">
                <div className="p-6 flex items-start gap-4">
                  <ExclamationTriangleIcon className="w-6 h-6 text-red-600 flex-shrink-0" />
                  <div className="flex-1">
                    <h4 className="text-red-900 font-bold mb-1 uppercase text-xs tracking-widest">Pipeline Fault: {processing.failedStep}</h4>
                    <p className="text-red-800 text-sm mb-4 font-medium">{processing.error}</p>
                    <div className="flex gap-3">
                      <button onClick={handleRetry} className="bg-red-600 text-white px-5 py-2.5 rounded-xl font-bold hover:bg-red-700 transition-all shadow-sm text-sm active:scale-95">
                        Retry Step
                      </button>
                      <button onClick={() => setShowErrorDetails(!showErrorDetails)} className="text-red-700 text-xs font-bold uppercase tracking-widest px-2 py-2">
                        {showErrorDetails ? 'Hide Log' : 'Technical Details'}
                      </button>
                    </div>
                  </div>
                </div>
                {showErrorDetails && (
                  <div className="p-4 bg-slate-900 text-slate-300 font-mono text-[10px] border-t border-slate-800">
                    [SYSTEM_FAULT] Status: {processing.failedStep}{"\n"}
                    [SYSTEM_FAULT] Trace: {processing.error}{"\n"}
                    [SYSTEM_FAULT] Local Time: {new Date().toLocaleTimeString()}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Editor and Audio Controls */}
        <div className="lg:col-span-5 flex flex-col h-full bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden min-h-[500px]">
          <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
            <h3 className="font-bold text-slate-700 flex items-center gap-2 text-sm uppercase tracking-widest">
              <SpeakerWaveIcon className="w-5 h-5 text-indigo-500" />
              Transcript Editor
            </h3>
            <button 
              onClick={downloadTranscript}
              disabled={segments.length === 0}
              className="p-2 hover:bg-slate-200 rounded-xl disabled:opacity-30 transition-colors" 
              title="Download SRT"
            >
              <ArrowDownTrayIcon className="w-5 h-5 text-slate-600" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white">
            {segments.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-slate-300 text-center p-8 space-y-4">
                <LanguageIcon className="w-12 h-12 opacity-10" />
                <p className="italic text-sm font-medium">Processing will populate the transcript editor here.</p>
              </div>
            ) : (
              segments.map((seg, idx) => {
                const isActive = currentTime >= seg.start && currentTime <= seg.end;
                return (
                  <div 
                    key={seg.id}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer relative group ${
                      isActive 
                        ? 'bg-indigo-50 border-indigo-200 shadow-sm ring-2 ring-indigo-100' 
                        : 'bg-slate-50 border-slate-100 hover:border-slate-300'
                    }`}
                    onClick={() => { if (videoRef.current) videoRef.current.currentTime = seg.start; }}
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${isActive ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                        {seg.start.toFixed(2)}s - {seg.end.toFixed(2)}s
                      </span>
                    </div>
                    <textarea
                      value={seg.text}
                      onChange={(e) => {
                        const newSegs = [...segments];
                        newSegs[idx].text = e.target.value;
                        setSegments(newSegs);
                      }}
                      className="w-full bg-transparent border-none focus:ring-0 text-sm p-0 resize-none h-auto overflow-hidden text-slate-800 font-medium leading-relaxed"
                      rows={2}
                    />
                  </div>
                );
              })
            )}
          </div>

          {dubbedAudio && (
            <div className="p-5 bg-slate-900 text-white border-t border-slate-800 shadow-2xl space-y-5">
              <div className="flex items-center gap-5">
                {/* Playback Toggle Button */}
                <div className="flex-shrink-0">
                  <button 
                    onClick={togglePlayback}
                    className="bg-blue-600 text-white w-14 h-14 rounded-full flex items-center justify-center hover:bg-blue-500 transition-all shadow-[0_0_15px_rgba(37,99,235,0.4)] active:scale-95 group"
                    aria-label={isAudioPlaying ? "Pause" : "Play"}
                  >
                    {isAudioPlaying ? (
                      <PauseIcon className="w-7 h-7 fill-current" />
                    ) : (
                      <PlayIcon className="w-7 h-7 fill-current ml-1" />
                    )}
                  </button>
                </div>

                {/* Sliders Area */}
                <div className="flex-1 flex flex-col gap-3">
                  {/* Seek Bar Row */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex justify-between items-center px-0.5">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Audio Track</span>
                      <span className="text-[10px] font-mono text-blue-400">
                        {formatAudioTime(audioPosition)} / {formatAudioTime(audioDuration)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max={audioDuration || 100}
                      step="0.01"
                      value={audioPosition}
                      onChange={handleSeek}
                      className="w-full h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-500 hover:accent-blue-400 transition-all"
                    />
                  </div>
                  
                  {/* Volume Slider Row */}
                  <div className="flex items-center gap-3">
                    {volume === 0 ? <SpeakerXMarkIcon className="w-4 h-4 text-slate-500 flex-shrink-0" /> : <SpeakerWaveIcon className="w-4 h-4 text-slate-500 flex-shrink-0" />}
                    <input
                      type="range"
                      min="0" max="1.5" step="0.05"
                      value={volume}
                      onChange={(e) => setVolume(parseFloat(e.target.value))}
                      className="flex-1 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-slate-400"
                      title="Master Volume"
                    />
                  </div>
                </div>
              </div>

              {/* Download Actions Row */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/50">
                <button 
                  onClick={downloadAudio}
                  className="flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 py-2.5 rounded-xl text-[10px] font-bold transition-all active:scale-95 text-slate-300"
                >
                  <ArrowDownTrayIcon className="w-3.5 h-3.5" />
                  EXPORT WAV
                </button>
                <button 
                  onClick={downloadTranscript}
                  className="flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 py-2.5 rounded-xl text-[10px] font-bold transition-all active:scale-95 text-slate-300"
                >
                  <ArrowDownTrayIcon className="w-3.5 h-3.5" />
                  EXPORT SRT
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="max-w-6xl mx-auto mt-16 text-center text-slate-400 text-[10px] pb-12 border-t border-slate-200 pt-10 uppercase tracking-[0.4em] font-bold opacity-60">
        AI Multimodal Dubbing Core • Gemini Flash 3 • Vertex AI Voice Synth
      </footer>
    </div>
  );
};

export default App;
