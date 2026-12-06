// Flaming Vulpine Whisperer — spotting a vocabulary list read back as speech.
//
// The vocabulary goes to the server as the transcription prompt, so names come
// out spelled right.  Give a speech model a prompt and audio with little or no
// speech in it, and it can read the prompt back as if you'd said it.  Some
// servers add a list of their own: speech-gateway primes Qwen3-ASR with one,
// and pink noise or a hum came back as that whole list, every time.
//
// Two checks:
//   - the text is mostly words from the user's own vocabulary
//   - the text is shaped like a list, not speech: many short comma-separated
//     items and no sentence anywhere (catches a server's list we never see)

function echoWords(s) {
    return String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

// "Siobhan, Nguyen, Kubernetes." with that vocabulary is an echo, with or
// without the commas.  Fewer than three words never is: people do say a name
// on its own, and losing that is worse than a flash of the list.
function isVocabularyEcho(text, vocabulary) {
    const vocab = new Set(echoWords(vocabulary));
    if (!vocab.size) return false;
    const said = echoWords(text);
    if (said.length < 3) return false;
    const known = said.filter(w => vocab.has(w)).length;
    return known / said.length >= 0.8;
}

// overheard's listEcho: 8+ items, nearly all of them three words or fewer,
// and no sentence break inside.
function isListShaped(text) {
    const items = String(text || '').split(',').map(x => x.trim()).filter(Boolean);
    if (items.length < 8) return false;
    const short = items.filter(x => x.split(/\s+/).length <= 3).length;
    return short / items.length >= 0.9 && !/[.?!]\s+\S/.test(text);
}

// Live passes get both checks: a dropped live pass costs nothing, since the
// next one or the final replaces it.  The final only gets the vocabulary check,
// so a dictated shopping list still goes through.
function echoReason(text, vocabulary, live) {
    if (isVocabularyEcho(text, vocabulary)) return 'vocabulary echo';
    if (live && isListShaped(text)) return 'list echo';
    return '';
}

if (typeof module !== 'undefined') module.exports = { echoReason, isVocabularyEcho, isListShaped };
