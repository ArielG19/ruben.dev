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
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let sdkPromise = null;
  let conversation = null;
  let session = 0;        // increases with every start or stop: late callbacks are ignored
  let voice = false;
  let frame = 0;
  let micTimer = 0;
  let micSilent = false;  // the visitor's microphone has not given any sound so far

  root.hidden = false;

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

  // idle | connecting | live | ended
  function setState(state, text) {
    root.dataset.state = state;
    root.dataset.mode = voice ? 'voice' : 'text';
    status.textContent = text;
    input.disabled = state !== 'live';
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
    mic.hidden = !several;
  }

  function micWorks() {
    clearInterval(micTimer);
    if (!micSilent) return;
    micSilent = false;
    mic.hidden = true;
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
    mic.hidden = true;
    setNotice(problem);
  }

  function problemFor(error) {
    if (error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
      return 'No tengo permiso para usar el micrófono. Puedes escribir tu pregunta.';
    }
    if (error && error.name === 'NotFoundError') {
      return 'No encuentro ningún micrófono. Puedes escribir tu pregunta.';
    }
    // 4300: the agent has used up its conversations for today
    if (error && error.closeCode === 4300) {
      return 'El asistente ha llegado a su límite de conversaciones por hoy. Vuelve mañana o escríbeme por el formulario.';
    }
    return 'El asistente no está disponible ahora mismo. Puedes escribirme por el formulario.';
  }

  async function start(withVoice, firstQuestion) {
    const current = ++session;
    voice = withVoice;
    log.replaceChildren();
    setNotice('');
    mic.hidden = true;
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
          const text = sdk.stripAudioTags(message).trim();
          if (text === '...') return; // the agent's own mark for a silent turn
          // Typed questions are already in the log
          if (!text || (fromUser && !withVoice)) return;
          // The greeting is redundant when the visitor has already asked something
          if (!fromUser && firstQuestion && text.startsWith(GREETING)) return;
          addMessage(fromUser ? 'user' : 'agent', text);
          if (!fromUser && !withVoice) setState('live', 'Escribe tu pregunta');
        },
        onModeChange: ({ mode }) => {
          if (current !== session || !withVoice || !conversation) return;
          root.dataset.speaking = String(mode === 'speaking');
          status.textContent = mode === 'speaking' ? 'Hablando' : 'Te escucho';
        },
        onDisconnect: details => {
          if (current !== session) return;
          const failed = details && details.reason === 'error';
          finish('Conversación terminada', failed ? problemFor(details) : '');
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
        status.textContent = 'Pensando...';
      }
      if (!withVoice && window.matchMedia('(hover: hover)').matches) input.focus();
      animateOrb();
      if (withVoice) watchMic();
    } catch (error) {
      if (current !== session) return;
      const noMic = error && ['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(error.name);
      const full = error && error.closeCode === 4300;
      finish(noMic ? 'Micrófono no disponible' : full ? 'Límite de hoy alcanzado' : 'Sin conexión', problemFor(error));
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
    conversation.sendUserMessage(text);
    status.textContent = 'Pensando...';
    input.value = '';
  });

  micSelect.addEventListener('change', async () => {
    const id = micSelect.value;
    if (!id) return;
    try { localStorage.setItem(MIC_KEY, id); } catch { /* private mode: only for this conversation */ }
    if (!conversation) return setNotice('Micrófono elegido. Pulsa «Hablar» para probarlo.');
    const current = session;
    try {
      conversation.sendUserActivity(); // keeps the agent from hanging up meanwhile
      await conversation.changeInputDevice({ inputDeviceId: id });
      if (current !== session) return;
      setNotice('Micrófono cambiado. Habla ahora; si sigo sin oírte, prueba con otro:');
      watchMic();
    } catch {
      if (current === session) setNotice('No he podido usar ese micrófono. Prueba con otro:');
    }
  });

  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePanel(true);
  });

  window.addEventListener('pagehide', () => {
    if (conversation) stop();
  });
})();
