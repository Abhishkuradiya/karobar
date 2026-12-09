import { createContext, useContext, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export const VoiceCommandContext = createContext(null);

export function useVoiceCommandHandler(handler, commandContext = null) {
  const registerHandler = useContext(VoiceCommandContext);
  const location = useLocation();
  const navigate = useNavigate();
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!registerHandler) return undefined;
    return registerHandler((intent) => handlerRef.current(intent), commandContext);
  }, [commandContext, registerHandler]);

  useEffect(() => {
    const intent = location.state?.voiceCommand;
    if (!intent) return;
    const nextState = { ...location.state };
    delete nextState.voiceCommand;
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: Object.keys(nextState).length ? nextState : null,
    });
    handlerRef.current(intent);
  }, [location.key, location.pathname, location.search, location.state, navigate]);
}
