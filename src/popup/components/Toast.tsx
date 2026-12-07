import React, { createContext, useCallback, useContext, useRef, useState } from 'react';

type ToastType = 'success' | 'error' | 'info';

interface ToastMessage {
  id: number;
  text: string;
  type: ToastType;
  exiting?: boolean;
}

interface ToastContextValue {
  toast: (text: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

const ICONS: Record<ToastType, string> = {
  success: '',
  error: '',
  info: '',
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const idRef = useRef(0);

  const toast = useCallback((text: string, type: ToastType = 'success') => {
    const id = ++idRef.current;
    setMessages(prev => [...prev.slice(-4), { id, text, type }]); // keep max 5
    // Auto dismiss after 2.5s
    setTimeout(() => {
      setMessages(prev => prev.map(m => m.id === id ? { ...m, exiting: true } : m));
      setTimeout(() => {
        setMessages(prev => prev.filter(m => m.id !== id));
      }, 250);
    }, 2500);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      {messages.length > 0 && (
        <div className="toast-container">
          {messages.map(m => (
            <div
              key={m.id}
              className={`toast toast-${m.type}${m.exiting ? ' toast-exit' : ''}`}
              role="status"
              aria-live="polite"
            >
              <span style={{ fontSize: 14, fontWeight: 800 }}>{ICONS[m.type]}</span>
              <span>{m.text}</span>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}
