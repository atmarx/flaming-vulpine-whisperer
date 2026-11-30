// Flaming Vulpine Whisperer — Options

const endpointEl = document.getElementById('endpoint');
const languageEl = document.getElementById('language');
const modelEl = document.getElementById('model');
const vocabularyEl = document.getElementById('vocabulary');
const insertModeEl = document.getElementById('insertMode');
const liveModelEl = document.getElementById('liveModel');
const fetchBtn = document.getElementById('fetch-models');
const endpointError = document.getElementById('endpointError');
const fetchStatus = document.getElementById('fetchStatus');
const saved = document.getElementById('savedIndicator');

let saveTimeout = null;

// Load saved settings
browser.storage.local.get(['endpoint', 'language', 'model', 'vocabulary', 'insertMode', 'liveModel']).then(s => {
    insertModeEl.value = s.insertMode || 'review';
    setLiveModels(s.liveModel && s.liveModel !== 'off' ? [s.liveModel] : [], s.liveModel || '');
    endpointEl.value = s.endpoint || '';
    languageEl.value = s.language || '';
    vocabularyEl.value = s.vocabulary || '';

    validateEndpoint();

    // If we have a saved model, show it in the dropdown
    if (s.model) {
        modelEl.innerHTML = '';
        const opt = document.createElement('option');
        opt.value = s.model;
        opt.textContent = s.model;
        opt.selected = true;
        modelEl.appendChild(opt);
        modelEl.disabled = false;
    }
});

function save() {
    browser.storage.local.set({
        endpoint: endpointEl.value.trim(),
        language: languageEl.value,
        model: modelEl.value,
        vocabulary: vocabularyEl.value.trim(),
        insertMode: insertModeEl.value,
        liveModel: liveModelEl.value
    });
    saved.classList.add('show');
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => saved.classList.remove('show'), 1500);
}

// Fetch only works against an endpoint that passes the https rule
function validateEndpoint() {
    const check = checkEndpoint(endpointEl.value);
    endpointError.textContent = check.ok ? '' : check.error;
    fetchBtn.disabled = !check.ok;
    return check;
}

endpointEl.addEventListener('input', () => {
    validateEndpoint();
    save();
});
languageEl.addEventListener('change', save);
modelEl.addEventListener('change', save);
vocabularyEl.addEventListener('input', save);
insertModeEl.addEventListener('change', save);
liveModelEl.addEventListener('change', save);

// Live text: off, same as the main model, or any model the server lists
function setLiveModels(models, selected) {
    liveModelEl.length = 2;   // keep "same" and "off"
    models.forEach(id => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = 'On, with ' + id;
        liveModelEl.appendChild(opt);
    });
    liveModelEl.value = selected;
    if (liveModelEl.value !== selected) liveModelEl.value = '';
}

// Fetch models from the server
fetchBtn.addEventListener('click', async () => {
    const check = validateEndpoint();
    if (!check.ok) return;
    const base = check.base;

    fetchBtn.disabled = true;
    fetchStatus.textContent = 'Fetching...';
    fetchStatus.className = 'fetch-status';

    try {
        const res = await fetch(base + '/v1/models');
        if (!res.ok) throw new Error('Server returned ' + res.status);

        const data = await res.json();
        const models = (data.data || []).map(m => m.id).filter(Boolean);

        if (models.length === 0) throw new Error('No models found');

        // Populate dropdown
        const previousModel = modelEl.value;
        modelEl.innerHTML = '';
        models.forEach(id => {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = id;
            if (id === previousModel) opt.selected = true;
            modelEl.appendChild(opt);
        });
        modelEl.disabled = false;
        setLiveModels(models, liveModelEl.value);

        fetchStatus.textContent = models.length + ' model' + (models.length > 1 ? 's' : '');
        fetchStatus.className = 'fetch-status ok';
        save();
    } catch (e) {
        fetchStatus.textContent = e.message;
        fetchStatus.className = 'fetch-status error';
    } finally {
        fetchBtn.disabled = false;
    }
});
