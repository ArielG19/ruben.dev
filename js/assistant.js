/**
 * Asistente con IA (ElevenLabs Agents)
 * The SDK is only downloaded, and ElevenLabs only contacted, when the visitor
 * starts a conversation. The agent id is public by design: the agent itself only
 * accepts this site's origin and has its own duration and daily limits.
 */
(() => {
  const AGENT_ID = 'agent_2001maq9rctze28901j77v1teqmj';
  const GREETING = 'Hola, soy el asistente con IA'; // start of the agent's first message
  const SDK_URL = 'js/vendor/elevenlabs-client.min.js?v=1.45.0';

  const root = document.getElementById('assistant');
  const launcher = document.getElementById('assistant-launcher');
  if (!root || !launcher) return;

  const panel = document.getElementById('assistant-panel');
  const status = document.getElementById('assistant-status');
  const log = document.getElementById('assistant-log');
  const notice = document.getElementById('assistant-notice');
  const form = document.getElementById('assistant-form');
  const input = document.getElementById('assistant-input');
  const orb = document.getElementById('assistant-orb');
  const mic = document.getElementById('assistant-mic');
  const micSelect = document.getElementById('assistant-mic-select');
  const MIC_KEY = 'ruben_portfolio_mic';
  const THINKING = 'Pensando...';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let sdkPromise = null;
  let conversation = null;
  let session = 0;        // increases with every start or stop: late callbacks are ignored
  let voice = false;
  let frame = 0;
  let micTimer = 0;
  let micSilent = false;  // the visitor's microphone has not given any sound so far
  let micWanted = '';     // last microphone picked in the list
  let micSwitching = 0;   // session whose microphone is being changed right now

  root.hidden = false;
  panel.tabIndex = -1;    // so keepFocus() can leave the focus here

  function loadSdk() {
    if (window.ElevenLabsClient) return Promise.resolve(window.ElevenLabsClient);
    if (!sdkPromise) {
      sdkPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SDK_URL;
        script.onload = () => resolve(window.ElevenLabsClient);
        script.onerror = () => {
          sdkPromise = null;
          script.remove();
          reject(new Error('sdk'));
        };
        document.head.appendChild(script);
      });
    }
    return sdkPromise;
  }

  // Hiding or disabling the focused control would drop the focus out of the panel,
  // and Escape would no longer close it
  function keepFocus(change) {
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    change();
    if (focused && (focused.disabled || !focused.getClientRects().length)) panel.focus();
  }

  // idle | connecting | live | ended
  function setState(state, text) {
    keepFocus(() => {
      root.dataset.state = state;
      root.dataset.mode = voice ? 'voice' : 'text';
      status.textContent = text;
      input.disabled = state !== 'live';
    });
  }

  function showMicList(visible) {
    keepFocus(() => { mic.hidden = !visible; });
  }

  // For a turn that ends without an answer to show
  function stopThinking() {
    if (status.textContent === THINKING) status.textContent = voice ? 'Te escucho' : 'Escribe tu pregunta';
  }

  function setNotice(text) {
    notice.hidden = !text;
    notice.firstElementChild.textContent = text || '';
  }

  function addMessage(role, text) {
    const item = document.createElement('p');
    item.className = 'assistant__msg assistant__msg--' + role;
    const who = document.createElement('span');
    who.className = 'sr-only';
    who.textContent = role === 'user' ? 'Tú: ' : 'Asistente: ';
    item.append(who, text);
    log.appendChild(item);
    log.scrollTop = log.scrollHeight;
  }

  function animateOrb() {
    cancelAnimationFrame(frame);
    if (!voice || reduceMotion.matches) return;
    const tick = () => {
      if (!conversation) {
        orb.style.removeProperty('--level');
        return;
      }
      const level = Math.max(conversation.getOutputVolume() || 0, (conversation.getInputVolume() || 0) * 0.6);
      orb.style.setProperty('--level', Math.min(level, 1).toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    tick();
  }

  // Microphones the visitor can pick. Without permission the browser hides their ids
  async function listMics() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter(device => device.kind === 'audioinput' && device.deviceId &&
        !['default', 'communications'].includes(device.deviceId));
    } catch {
      return [];
    }
  }

  function savedMic() {
    try { return localStorage.getItem(MIC_KEY) || ''; } catch { return ''; }
  }

  function saveMic(id) {
    try { localStorage.setItem(MIC_KEY, id); } catch { /* private mode: only for this conversation */ }
  }

  async function warnSilentMic() {
    const current = session;
    micSilent = true;
    const mics = await listMics();
    if (current !== session || !micSilent) return;
    const several = mics.length > 1;
    setNotice(several
      ? 'No me llega sonido de tu micrófono. Si estás hablando, elige otro:'
      : 'No me llega sonido de tu micrófono. Comprueba que está conectado y sin silenciar, o escribe tu pregunta.');
    micSelect.replaceChildren(new Option('Elige un micrófono', ''), ...mics.map(device => new Option(device.label, device.deviceId)));
    const saved = savedMic();
    if (mics.some(device => device.deviceId === saved)) micSelect.value = saved;
    showMicList(several);
  }

  function micWorks() {
    clearInterval(micTimer);
    if (!micSilent) return;
    micSilent = false;
    showMicList(false);
    setNotice('');
  }

  // A wrong or muted microphone sends pure silence: say so after 5 s of listening
  function watchMic() {
    clearInterval(micTimer);
    let quiet = 0;
    micTimer = setInterval(() => {
      if (!conversation) return clearInterval(micTimer);
      if (conversation.getInputVolume() > 0.01) return micWorks();
      if (root.dataset.speaking === 'true') return;
      quiet += 250;
      if (quiet === 5000 && !micSilent) warnSilentMic();
    }, 250);
  }

  function finish(text, problem) {
    session += 1;
    conversation = null;
    clearInterval(micTimer);
    setState('ended', text);
    // With a silent microphone the notice and the list stay, ready for the next try
    if (micSilent && !problem) return void warnSilentMic();
    showMicList(false);
    setNotice(problem);
  }

  // The server reports the time limit as a normal close; the SDK also knows it as an error
  function outOfTime({ closeReason, context }) {
    return closeReason === 'Max call duration exceeded' || Boolean(context && context.type === 'max_duration_exceeded');
  }

  // What to show for an error: a short status and a notice with what the visitor can do
  function problemFor(error) {
    const { name, closeCode } = error || {};
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return { status: 'Micrófono no disponible', notice: 'No tengo permiso para usar el micrófono. Puedes escribir tu pregunta.' };
    }
    if (name === 'NotFoundError') {
      return { status: 'Micrófono no disponible', notice: 'No encuentro ningún micrófono. Puedes escribir tu pregunta.' };
    }
    // In use by another program, or unplugged just before opening it
    if (name === 'NotReadableError' || name === 'OverconstrainedError') {
      return { status: 'Micrófono no disponible', notice: 'No puedo usar tu micrófono. Comprueba que está conectado y que otra aplicación no lo tiene ocupado, o escribe tu pregunta.' };
    }
    // 4300: the agent has used up its conversations for today
    if (closeCode === 4300) {
      return { status: 'Límite de hoy alcanzado', notice: 'El asistente ha llegado a su límite de conversaciones por hoy. Vuelve mañana o escríbeme por el formulario.' };
    }
    if (error && outOfTime(error)) {
      return { status: 'Conversación terminada', notice: 'Hemos llegado a la duración máxima. Puedes empezar otra conversación.' };
    }
    return { status: 'Sin conexión', notice: 'El asistente no está disponible ahora mismo. Puedes escribirme por el formulario.' };
  }

  async function start(withVoice, firstQuestion) {
    const current = ++session;
    let greetingPending = Boolean(firstQuestion);
    voice = withVoice;
    log.replaceChildren();
    setNotice('');
    showMicList(false);
    micSilent = false;
    root.dataset.speaking = 'false';
    setState('connecting', 'Conectando...');
    if (firstQuestion) addMessage('user', firstQuestion);

    try {
      const sdk = await loadSdk();
      if (current !== session) return;

      const options = {
        agentId: AGENT_ID,
        connectionType: 'websocket',
        textOnly: !withVoice,
        onMessage: ({ message, role, source }) => {
          if (current !== session) return;
          const fromUser = role === 'user' || source === 'user';
          if (fromUser && !withVoice) return; // typed questions are already in the log
          const text = sdk.stripAudioTags(message).trim();
          // The greeting is redundant when the visitor has already asked something
          if (!fromUser && greetingPending) {
            greetingPending = false;
            if (text.startsWith(GREETING)) return;
          }
          // '...' is the agent's own mark for a silent turn
          if (!text || text === '...') {
            if (!fromUser) stopThinking();
            return;
          }
          addMessage(fromUser ? 'user' : 'agent', text);
          if (!fromUser && !withVoice) setState('live', 'Escribe tu pregunta');
        },
        onModeChange: ({ mode }) => {
          if (current !== session || !withVoice || !conversation) return;
          root.dataset.speaking = String(mode === 'speaking');
          status.textContent = mode === 'speaking' ? 'Hablando' : 'Te escucho';
        },
        // Only server errors carry an errorType. After the others the agent can still answer
        onError: (message, details) => {
          if (current !== session || !details || !('errorType' in details)) return;
          if (status.textContent !== THINKING) return;
          stopThinking();
          if (!micSilent) setNotice('No he podido responder. Prueba a preguntármelo otra vez.');
        },
        onDisconnect: details => {
          if (current !== session) return;
          const problematic = details && (details.reason === 'error' || outOfTime(details));
          if (!problematic) return finish('Conversación terminada', '');
          const problem = problemFor(details);
          finish(problem.status, problem.notice);
        }
      };

      if (withVoice) {
        const saved = savedMic();
        if (saved && (await listMics()).some(device => device.deviceId === saved)) options.inputDeviceId = saved;
        if (current !== session) return;
      }

      const opened = await sdk.Conversation.startSession(options);
      if (current !== session) {
        opened.endSession().catch(() => {});
        return;
      }

      conversation = opened;
      setState('live', withVoice ? 'Te escucho' : 'Escribe tu pregunta');
      if (typeof trackEvent === 'function') {
        trackEvent('assistant_start', { method: withVoice ? 'voice' : 'text' });
      }
      if (firstQuestion) {
        conversation.sendUserMessage(firstQuestion);
        status.textContent = THINKING;
      }
      if (!withVoice && window.matchMedia('(hover: hover)').matches) input.focus();
      animateOrb();
      if (withVoice) watchMic();
    } catch (error) {
      if (current !== session) return;
      const problem = problemFor(error);
      finish(problem.status, problem.notice);
    }
  }

  function stop() {
    const open = conversation;
    finish('Conversación terminada', '');
    if (open) open.endSession().catch(() => {});
  }

  function openPanel() {
    panel.hidden = false;
    root.classList.add('is-open');
    launcher.setAttribute('aria-expanded', 'true');
    document.getElementById('assistant-close').focus();
  }

  // Closing always hangs up, so the microphone is never left open
  function closePanel(returnFocus) {
    if (root.dataset.state === 'live' || root.dataset.state === 'connecting') stop();
    panel.hidden = true;
    root.classList.remove('is-open');
    launcher.setAttribute('aria-expanded', 'false');
    if (returnFocus) launcher.focus();
  }

  launcher.addEventListener('click', () => (panel.hidden ? openPanel() : closePanel(true)));
  document.getElementById('assistant-close').addEventListener('click', () => closePanel(true));
  document.getElementById('assistant-end').addEventListener('click', stop);
  root.querySelectorAll('[data-assistant-start]').forEach(button => {
    button.addEventListener('click', () => start(button.dataset.assistantStart === 'voice'));
  });
  root.querySelectorAll('[data-assistant-ask]').forEach(button => {
    button.addEventListener('click', () => start(false, button.textContent.trim()));
  });
  root.querySelectorAll('[data-assistant-contact]').forEach(link => {
    link.addEventListener('click', () => closePanel(false));
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || !conversation) return;
    addMessage('user', text);
    if (!micSilent) setNotice('');
    conversation.sendUserMessage(text);
    status.textContent = THINKING;
    input.value = '';
  });

  async function useMic(id) {
    try {
      conversation.sendUserActivity(); // keeps the agent from hanging up meanwhile
      await conversation.changeInputDevice({ inputDeviceId: id });
      return true;
    } catch {
      return false;
    }
  }

  micSelect.addEventListener('change', async () => {
    const current = session;
    micWanted = micSelect.value;
    if (!micWanted) return;
    if (!conversation) {
      saveMic(micWanted);
      return setNotice('Micrófono elegido. Pulsa «Hablar» para probarlo.');
    }
    // The SDK rejects a change during another one: the loop below goes on with the last pick
    if (micSwitching === current) return;
    micSwitching = current;
    clearInterval(micTimer); // sound from the old microphone does not count
    let id, works;
    do {
      id = micWanted;
      works = await useMic(id);
      if (works && micWanted === id) saveMic(id);
    } while (current === session && micWanted && micWanted !== id);
    if (micSwitching === current) micSwitching = 0;
    if (current !== session) return;
    setNotice(works
      ? 'Micrófono cambiado. Habla ahora; si sigo sin oírte, prueba con otro:'
      : 'No he podido usar ese micrófono. Prueba con otro:');
    watchMic();
  });

  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePanel(true);
  });

  window.addEventListener('pagehide', () => {
    if (conversation) stop();
  });
})();
