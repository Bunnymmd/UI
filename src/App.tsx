import React, { useState, useRef, useEffect, useMemo } from "react";
import { Monitor, Loader2, Settings, MessageSquare, Download, Undo2, Redo2, FileArchive, FileCode, Check, Send } from "lucide-react";
import JSZip from "jszip";
import { Button } from "./components/ui/button";
import { Textarea } from "./components/ui/textarea";
import { Input } from "./components/ui/input";
import { generateUI } from "./services/geminiService";
import { Message } from "./types";
import { cn } from "./lib/utils";

const exportCode = async (code: string, mode: "standalone" | "separate") => {
  if (mode === "standalone") {
    const blob = new Blob([code], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "generated_ui.html";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } else {
    const parser = new DOMParser();
    const doc = parser.parseFromString(code, "text/html");

    const styles = Array.from(doc.querySelectorAll("style")).map(s => s.innerHTML).join("\n");
    doc.querySelectorAll("style").forEach(s => s.remove());

    const scripts = Array.from(doc.querySelectorAll("script:not([src])")).map(s => s.innerHTML).join("\n");
    doc.querySelectorAll("script:not([src])").forEach(s => s.remove());

    if (styles) {
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = "./styles.css";
      doc.head.appendChild(link);
    }

    if (scripts) {
      const script = doc.createElement("script");
      script.src = "./script.js";
      doc.body.appendChild(script);
    }

    const finalHtml = `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;

    const zip = new JSZip();
    zip.file("index.html", finalHtml);
    if (styles) zip.file("styles.css", styles);
    if (scripts) zip.file("script.js", scripts);
    
    const content = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(content);
    const a = document.createElement("a");
    a.href = url;
    a.download = "generated_ui_project.zip";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
};

function useUndoableState<T>(initialState: T) {
  const [state, setState] = useState<T>(initialState);
  const [past, setPast] = useState<T[]>([]);
  const [future, setFuture] = useState<T[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const setWithHistory = (update: T | ((prev: T) => T), debounceMs?: number) => {
    setState((prevState) => {
      const newState = typeof update === "function" ? (update as any)(prevState) : update;
      if (prevState === newState) return prevState;

      if (debounceMs) {
        if (!timerRef.current) {
          setPast((p) => [...p, prevState]);
          setFuture([]);
        } else {
          clearTimeout(timerRef.current);
        }
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
        }, debounceMs);
      } else {
        setPast((p) => [...p, prevState]);
        setFuture([]);
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
      }
      return newState;
    });
  };

  const undo = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setState((currentState) => {
      let nextState = currentState;
      setPast((p) => {
        if (p.length === 0) return p;
        const previous = p[p.length - 1];
        nextState = previous;
        setFuture((f) => [currentState, ...f]);
        return p.slice(0, p.length - 1);
      });
      return nextState;
    });
  };

  const redo = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setState((currentState) => {
      let nextState = currentState;
      setFuture((f) => {
        if (f.length === 0) return f;
        const next = f[0];
        nextState = next;
        setPast((p) => [...p, currentState]);
        return f.slice(1);
      });
      return nextState;
    });
  };

  return { state, setWithHistory, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0 };
}

// Injected Script for hovering
const HOVER_SCRIPT = `
<script>
  let prevHovered = null;
  let prevOutline = null;
  let prevOutlineOffset = null;
  document.addEventListener('mouseover', (e) => {
    e.stopPropagation();
    if (prevHovered && prevHovered === e.target) return;
    if (prevHovered) {
      prevHovered.style.outline = prevOutline;
      prevHovered.style.outlineOffset = prevOutlineOffset;
    }
    prevHovered = e.target;
    prevOutline = prevHovered.style.outline;
    prevOutlineOffset = prevHovered.style.outlineOffset;
    prevHovered.style.outline = '2px solid #3b82f6';
    prevHovered.style.outlineOffset = '-2px';
    
    try {
      const clone = e.target.cloneNode(false);
      const html = clone.outerHTML;
      const openingTagMatch = html.match(/^<[^>]+>/);
      if (openingTagMatch) {
         window.parent.postMessage({ type: 'HOVER_ELEMENT', tagSnippet: openingTagMatch[0] }, '*');
      }
    } catch(err) {}
  }, true);

  document.addEventListener('mouseout', (e) => {
    if (prevHovered && e.target === prevHovered) {
      prevHovered.style.outline = prevOutline;
      prevHovered.style.outlineOffset = prevOutlineOffset;
      prevHovered = null;
    }
  }, true);
</script>
`;

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"preview" | "code" | "split">("split");
  const [sidebarTab, setSidebarTab] = useState<"chat" | "settings">("chat");

  const { state: appState, setWithHistory: setAppState, undo, redo, canUndo, canRedo } = useUndoableState({
    activeCode: "",
    apiUrl: "",
    apiKey: "",
    apiModel: "gpt-4o",
    temperature: 0.7,
    worldbook: "",
    jailbreak: "",
    systemPrompt: ""
  });

  const updateSettings = <K extends keyof typeof appState>(key: K, value: typeof appState[K]) => {
    setAppState(s => ({ ...s, [key]: value }), 500);
  };
  
  const [isPulling, setIsPulling] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'HOVER_ELEMENT' && e.data.tagSnippet && textAreaRef.current) {
        if (!appState.activeCode) return;
        const codeStr = appState.activeCode;
        const idx = codeStr.indexOf(e.data.tagSnippet);
        if (idx !== -1) {
          textAreaRef.current.focus();
          textAreaRef.current.setSelectionRange(idx, idx + e.data.tagSnippet.length);
          
          const textUpToIdx = codeStr.substring(0, idx);
          const lines = textUpToIdx.split('\\n').length;
          
          const lineHeight = 21; 
          textAreaRef.current.scrollTop = Math.max(0, (lines - 4) * lineHeight);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [appState.activeCode]);

  const handlePullModels = async () => {
    if (!appState.apiUrl || !appState.apiKey) {
      alert("请先提供 API 接口地址与 API 密钥以拉取模型列表。");
      return;
    }
    
    setIsPulling(true);
    try {
      const baseUrl = appState.apiUrl.endsWith('/chat/completions') 
        ? appState.apiUrl.replace('/chat/completions', '/models') 
        : `${appState.apiUrl.replace(/\/+$/, '')}/models`;
        
      const res = await fetch(baseUrl, {
        headers: { "Authorization": `Bearer ${appState.apiKey}` }
      });
      if (!res.ok) throw new Error("API 错误");
      const data = await res.json();
      if (data && data.data && Array.isArray(data.data)) {
        const models = data.data.map((m: any) => m.id);
        setAvailableModels(models);
        if (models.length > 0) {
          setAppState(s => ({ ...s, apiModel: models[0] }));
        }
      }
    } catch (e) {
      alert("拉取模型失败，请检查 API 接口和密钥。");
    } finally {
      setIsPulling(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userMsg: Message = { id: Date.now().toString(), role: "user", content: input.trim() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const history = messages.map(m => ({
        role: m.role,
        parts: [{ text: m.content }]
      }));
      
      const newCode = await generateUI(
        `[破甲指令: ${appState.jailbreak || '无'}]\n[设定集/世界书: ${appState.worldbook || '无'}]\n[提示词: ${appState.systemPrompt || '无'}]\n用户的请求是: ${userMsg.content}`, 
        history,
        appState.apiUrl,
        appState.apiKey,
        appState.apiModel,
        appState.temperature
      );
      
      const modelMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: "model",
        content: "Generation completed.",
        code: newCode
      };
      
      setMessages((prev) => [...prev, modelMsg]);
      setAppState(s => ({ ...s, activeCode: newCode }));
    } catch (error) {
      console.error("生成UI失败:", error);
      setMessages((prev) => [
        ...prev,
        { id: Date.now().toString(), role: "model", content: "错误: 生成UI失败，请检查相关连接参数。" }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const previewSrcDoc = useMemo(() => {
    if (!appState.activeCode) return "";
    return appState.activeCode + HOVER_SCRIPT;
  }, [appState.activeCode]);

  return (
    <div className="flex h-screen bg-gray-50 text-gray-900 font-sans overflow-hidden">
      
      {/* Left Sidebar - IDE Style */}
      <div className="w-[320px] flex flex-col border-r border-gray-200 bg-white shrink-0 z-20">
        <header className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
           <div className="flex items-center gap-2">
             <div className="w-5 h-5 bg-blue-500 rounded flex items-center justify-center">
               <Monitor className="w-3 h-3 text-white" />
             </div>
             <h1 className="font-semibold text-sm tracking-tight text-gray-900">
               生成式UI工坊
             </h1>
           </div>
        </header>

        <div className="flex w-full border-b border-gray-200 bg-gray-50">
           <button 
             onClick={() => setSidebarTab('chat')} 
             className={cn("flex-1 py-3 text-[12px] font-semibold tracking-wider transition-colors", sidebarTab === 'chat' ? 'text-blue-600 border-b-2 border-blue-500' : 'text-gray-500 hover:text-gray-900')}
           >
             构思对话
           </button>
           <button 
             onClick={() => setSidebarTab('settings')} 
             className={cn("flex-1 py-3 text-[12px] font-semibold tracking-wider transition-colors", sidebarTab === 'settings' ? 'text-blue-600 border-b-2 border-blue-500' : 'text-gray-500 hover:text-gray-900')}
           >
             系统设置
           </button>
        </div>

        {sidebarTab === 'chat' ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5" ref={scrollRef}>
              {messages.length === 0 ? (
                <div className="flex flex-col h-full items-center justify-center text-center space-y-4 pt-10">
                  <MessageSquare className="w-8 h-8 text-gray-400" />
                  <div>
                    <h2 className="text-sm font-medium text-gray-900 mb-2">我能为您设计些什么？</h2>
                    <p className="text-[12px] text-gray-500 leading-relaxed max-w-[240px]">
                      描述您想构建的界面，我将生成代码。
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 w-full mt-4">
                    {[
                      "一个带有图表的现代SaaS仪表盘",
                      "一个带有深色模式的时尚作品集",
                      "一个包含3个层级的定价页面"
                    ].map(suggestion => (
                      <button 
                        key={suggestion}
                        onClick={() => setInput(suggestion)}
                        className="text-left text-[12px] px-3 py-2.5 rounded hover:bg-gray-100 text-gray-600 hover:text-gray-900 transition-colors border border-gray-200 hover:border-gray-300"
                      >
                         {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div key={msg.id} className={cn("flex flex-col gap-1.5", msg.role === "user" ? "items-end" : "items-start")}>
                    <div
                      className={cn(
                        "px-4 py-3 max-w-[90%] text-[13px] leading-relaxed rounded-xl shadow-sm",
                        msg.role === "user"
                          ? "bg-blue-600 text-white rounded-br-sm"
                          : "bg-white text-gray-800 rounded-bl-sm border border-gray-200 shadow-sm"
                      )}
                    >
                      {msg.content}
                    </div>
                    {msg.code && (
                      <button 
                        className="text-[10px] font-semibold text-blue-500 hover:text-blue-600 transition-colors flex items-center gap-1.5 mt-1 px-1"
                        onClick={() => setAppState(s => ({ ...s, activeCode: msg.code || "" }))}
                      >
                        <Check className="w-3 h-3" /> 恢复至预览
                      </button>
                    )}
                  </div>
                ))
              )}
              {isLoading && (
                <div className="flex items-center gap-2 text-gray-500 text-[12px] py-2 px-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  生成中...
                </div>
              )}
            </div>

            <div className="p-4 border-t border-gray-200 bg-white">
              <form onSubmit={handleSubmit} className="relative">
                <Textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="输入您的UI需求..."
                  className="resize-none bg-gray-50 border-gray-200 text-gray-900 focus-visible:ring-1 focus-visible:ring-blue-500 rounded-lg min-h-[90px] text-[13px] p-3 placeholder:text-gray-400"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || isLoading}
                  className="absolute bottom-3 right-3 w-8 h-8 flex items-center justify-center bg-blue-600 text-white rounded hover:bg-blue-500 disabled:opacity-50 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-[12px] font-semibold tracking-wider text-gray-500">API 接口 (Endpoint)</label>
                <Input 
                  value={appState.apiUrl}
                  onChange={(e) => updateSettings('apiUrl', e.target.value)}
                  placeholder="https://api.openai.com/v1" 
                  className="bg-white border-gray-200 text-[12px] h-9 focus-visible:ring-blue-500"
                />
              </div>
              
              <div className="space-y-2">
                <label className="text-[12px] font-semibold tracking-wider text-gray-500">API 密钥 (Key)</label>
                <Input 
                  type="password"
                  value={appState.apiKey}
                  onChange={(e) => updateSettings('apiKey', e.target.value)}
                  placeholder="sk-..." 
                  className="bg-white border-gray-200 text-[12px] h-9 focus-visible:ring-blue-500"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-[12px] font-semibold tracking-wider text-gray-500">模型 (Model)</label>
                  <button 
                    onClick={handlePullModels}
                    className="text-[10px] text-blue-500 hover:text-blue-600 flex items-center gap-1"
                  >
                    {isPulling ? '获取中...' : <><Download className="w-3 h-3" /> 获取列表</>}
                  </button>
                </div>
                {availableModels.length > 0 ? (
                  <select 
                    value={appState.apiModel}
                    onChange={(e) => updateSettings('apiModel', e.target.value)}
                    className="w-full bg-white border border-gray-200 rounded-md px-3 h-9 text-[12px] text-gray-900 focus-visible:ring-1 focus-visible:ring-blue-500 outline-none"
                  >
                    {availableModels.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                ) : (
                  <Input 
                    value={appState.apiModel}
                    onChange={(e) => updateSettings('apiModel', e.target.value)}
                    placeholder="gpt-4o" 
                    className="bg-white border-gray-200 text-[12px] h-9 focus-visible:ring-blue-500"
                  />
                )}
              </div>

              <div className="space-y-3 pt-4 border-t border-gray-200">
                <label className="flex justify-between items-center text-[12px] font-semibold tracking-wider text-gray-500">
                  <span>文本温度 (Temperature)</span>
                  <span className="text-gray-900">{appState.temperature.toFixed(2)}</span>
                </label>
                <input 
                  type="range" min="0" max="2" step="0.1" 
                  value={appState.temperature}
                  onChange={(e) => updateSettings('temperature', parseFloat(e.target.value))}
                  className="w-full accent-blue-500"
                />
              </div>

              <div className="space-y-2 pt-4 border-t border-gray-200">
                <label className="text-[12px] font-semibold tracking-wider text-gray-500">系统提示词 (System Prompt)</label>
                <Textarea 
                  value={appState.systemPrompt}
                  onChange={(e) => updateSettings('systemPrompt', e.target.value)}
                  className="bg-white border-gray-200 text-[12px] min-h-[80px] focus-visible:ring-blue-500 p-3"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right Content Area - IDE Style */}
      <div className="flex-1 flex flex-col min-w-0 bg-gray-50">
        
        {/* Top Toolbar */}
        <div className="h-12 border-b border-gray-200 bg-white flex items-center justify-between px-4 shrink-0">
          
          <div className="flex bg-gray-100 rounded-md p-0.5 border border-gray-200">
             {(['preview', 'code', 'split'] as const).map(mode => (
               <button 
                 key={mode}
                 onClick={() => setViewMode(mode)} 
                 className={cn("px-4 py-1 text-[11px] font-medium capitalize rounded-sm transition-colors", viewMode === mode ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-900")}
               >
                 {mode === 'preview' ? '预览' : mode === 'code' ? '代码' : '分屏'}
               </button>
             ))}
          </div>

          <div className="flex items-center gap-2">
            {appState.activeCode && (
              <>
                <button
                  onClick={() => exportCode(appState.activeCode, "standalone")}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-gray-50 hover:bg-gray-100 border border-gray-200 text-[11px] text-gray-600 transition-colors"
                >
                  <FileCode className="w-3.5 h-3.5 text-blue-500" /> 导出单文件HTML
                </button>
                <button
                  onClick={() => exportCode(appState.activeCode, "separate")}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-gray-50 hover:bg-gray-100 border border-gray-200 text-[11px] text-gray-600 transition-colors"
                >
                  <FileArchive className="w-3.5 h-3.5 text-blue-500" /> 导出ZIP项目
                </button>
                <div className="w-[1px] h-4 bg-gray-300 mx-2"></div>
              </>
            )}

            <button
               onClick={undo}
               disabled={!canUndo}
               className="p-1.5 text-gray-500 hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 rounded hover:bg-gray-100 transition-colors"
               title="撤回修改"
            >
               <Undo2 className="w-4 h-4" />
            </button>
            <button
               onClick={redo}
               disabled={!canRedo}
               className="p-1.5 text-gray-500 hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 rounded hover:bg-gray-100 transition-colors"
               title="重做修改"
            >
               <Redo2 className="w-4 h-4" />
            </button>
          </div>
          
        </div>

        {/* Main Work Area */}
        <div className="flex-1 overflow-hidden relative">
          {appState.activeCode ? (
            <div className={cn("absolute inset-0 flex", viewMode === "split" ? "flex-row" : "flex-col")}>
              
              {(viewMode === "preview" || viewMode === "split") && (
                <div className={cn("flex-1 overflow-hidden relative bg-white border-2 border-gray-100", viewMode === "split" ? "border-r border-gray-200" : "")}>
                   <iframe
                     srcDoc={previewSrcDoc}
                     className="absolute inset-0 w-full h-full border-0"
                     title="UI Preview"
                     sandbox="allow-scripts allow-same-origin"
                   />
                </div>
              )}

              {(viewMode === "code" || viewMode === "split") && (
                <div className="flex-1 overflow-hidden flex flex-col bg-white border-2 border-gray-100">
                  <textarea 
                    ref={textAreaRef}
                    value={appState.activeCode}
                    onChange={(e) => setAppState(s => ({...s, activeCode: e.target.value}), 300)}
                    className="flex-1 w-full p-4 text-[13px] font-mono whitespace-pre text-gray-800 bg-transparent resize-none outline-none leading-relaxed selection:bg-blue-100"
                    spellCheck={false}
                  />
                </div>
              )}
            </div>
          ) : (
             <div className="absolute inset-0 flex items-center justify-center">
                <div className="flex flex-col items-center justify-center gap-4 text-center">
                  <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center border border-gray-200 shadow-sm">
                    <Monitor className="w-8 h-8 text-gray-400" />
                  </div>
                  <div>
                    <h3 className="text-lg font-medium text-gray-900">暂无源文件代码</h3>
                    <p className="text-[13px] text-gray-500 mt-1">
                      请在左侧区域描述您的UI需求
                    </p>
                  </div>
                </div>
             </div>
          )}
        </div>
      </div>
    </div>
  );
}

