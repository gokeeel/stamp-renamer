import { softCopy } from './egras.js';

// Only this extension's own bridge (injected into the portal pages listed in manifest.json) can send these messages.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== 'egras-fetch') return false;
  softCopy(msg.link).then((pdf) => reply({ pdf }), (e) => reply({ error: e.message }));
  return true; // the answer comes later
});
