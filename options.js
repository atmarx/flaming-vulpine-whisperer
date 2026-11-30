// Flaming Vulpine Whisperer — Options

const endpointEl = document.getElementById('endpoint');
const languageEl = document.getElementById('language');
const modelEl = document.getElementById('model');
const vocabularyEl = document.getElementById('vocabulary');
const insertModeEl = document.getElementById('insertMode');
const fetchBtn = document.getElementById('fetch-models');
const fetchStatus = document.getElementById('fetchStatus');
const saved = document.getElementById('savedIndicator');

let saveTimeout = null;

// Load saved settings
browser.storage.local.get(['endpoint', 'language', 'model', 'vocabulary', 'insertMode']).then(s => {
    insertModeEl.value = s.insertMode || 'review';
    endpointEl.value = s.endpoint || '';
    languageEl.value = s.language || '';
    vocabularyEl.value = s.vocabulary || '';

    // Enable fetch button if endpoint is set
    if (s.endpoint) {
        fetchBtn.disabled = false;
    }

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
        insertMode: insertModeEl.value
    });
    saved.classList.add('show');
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => saved.classList.remove('show'), 1500);
}

// Enable/disable fetch button based on endpoint
endpointEl.addEventListener('input', () => {
    fetchBtn.disabled = !endpointEl.value.trim();
    save();
});
languageEl.addEventListener('change', save);
modelEl.addEventListener('change', save);
vocabularyEl.addEventListener('input', save);
insertModeEl.addEventListener('change', save);

// Fetch models from the server
fetchBtn.addEventListener('click', async () => {
    const base = endpointEl.value.trim().replace(/\/+$/, '');
    if (!base) return;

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
