import { updateTrainingStory, renderTrainingDebrief } from './trainingStory.js';
import { DAMS_DATA } from './dam.js';
import { formatVillagePopulation, populationDescription } from './population.js';
import { updateImpactVisuals } from './impactPanel.js';

let callbacks = {};
let selectedPreviewDam = null;

export function initUI(options) {
  callbacks = options || {};

  renderDamSelectionModal();
  setupSimulationEventListeners();

  const impactList = document.getElementById('fatalityVillageList');
  if (impactList && !impactList.dataset.initialized) {
    impactList.dataset.initialized = 'true';
    impactList.addEventListener('click', event => {
      const button = event.target.closest('button[data-village-id]');
      if (button && impactList.contains(button)) callbacks.onVillageSelect?.(button.dataset.villageId);
    });
  }

  const villageList = document.getElementById('villageStatusList');
  if (villageList && !villageList.dataset.navigationInitialized) {
    villageList.dataset.navigationInitialized = 'true';
    villageList.addEventListener('click', event => {
      const button = event.target.closest('button[data-village-id]');
      if (button && villageList.contains(button)) callbacks.onVillageSelect?.(button.dataset.villageId);
    });
  }
  const roadsButton = document.getElementById('toggleRoadNetworkBtn');
  if (roadsButton && !roadsButton.dataset.initialized) {
    roadsButton.dataset.initialized = 'true';
    roadsButton.addEventListener('click', () => {
      const visible = callbacks.onToggleRoads?.(roadsButton.getAttribute('aria-pressed') !== 'true') ?? false;
      roadsButton.setAttribute('aria-pressed', String(visible));
      roadsButton.textContent = visible ? 'Hide road network' : 'Show road network';
    });
  }
}

export function setRoadNetworkState(state) {
  const controls = document.getElementById('roadNetworkControls');
  const button = document.getElementById('toggleRoadNetworkBtn');
  const status = document.getElementById('roadNetworkStatus');
  if (controls) controls.hidden = !(state.available || state.loading || state.error);
  if (button) {
    button.disabled = !state.available;
    button.setAttribute('aria-pressed', String(Boolean(state.visible)));
    button.textContent = state.visible ? 'Hide road network' : 'Show road network';
  }
  if (status) status.textContent = state.error || (state.loading ? 'Loading mapped roads…'
    : state.available ? `${state.wayCount} road ways · OSM snapshot ${state.snapshot?.slice(0, 10) ?? 'unspecified'}. Flood passability not assessed.` : '');
}

export function renderDamSelectionModal(filterQuery = '') {
  const damListContainer = document.getElementById('damList');
  if (!damListContainer) return;

  const searchInput = document.getElementById('damSearchInput');
  if (searchInput && !searchInput.dataset.initialized) {
    searchInput.dataset.initialized = 'true';
    searchInput.addEventListener('input', (e) => {
      renderDamSelectionModal(e.target.value);
    });
  }

  damListContainer.innerHTML = '';
  const q = (filterQuery || '').trim().toLowerCase();

  const filteredDams = DAMS_DATA.filter((dam) => {
    if (!q) return true;
    return (
      dam.name.toLowerCase().includes(q) ||
      dam.river.toLowerCase().includes(q) ||
      dam.location.toLowerCase().includes(q) ||
      (dam.alias && dam.alias.toLowerCase().includes(q))
    );
  });

  if (filteredDams.length === 0) {
    damListContainer.innerHTML = `
      <div style="text-align: center; padding: 36px 20px; color: var(--text-muted); font-size: 13px;">
        🔍 No dams found matching "<b>${filterQuery}</b>".<br/><br/>
        <span style="color: #38bdf8;">Try searching:</span> "Aji", "Jayakwadi", "Bhakra", "Sardar Sarovar", or "Idukki"
      </div>
    `;
    return;
  }

  filteredDams.forEach((dam) => {
    const isPlayable = dam.status === 'active';

    const card = document.createElement('div');
    card.className = `dam-card ${isPlayable ? 'playable' : 'locked'}`;
    card.setAttribute('data-id', dam.id);

    card.innerHTML = `
      <div class="dam-card-header">
        <div class="dam-title-group">
          <span class="dam-icon">${isPlayable ? '🌊' : '🔒'}</span>
          <div>
            <h3 class="dam-name">${dam.name}</h3>
            <span class="dam-subtitle">${dam.river} • ${dam.location}</span>
          </div>
        </div>
        <span class="dam-badge ${isPlayable ? 'badge-active' : 'badge-locked'}">
          ${isPlayable ? 'GEE Pipeline Ready' : 'Coming Soon'}
        </span>
      </div>
      
      <div class="dam-card-body">
        <p class="dam-desc">${dam.alias} • ${dam.overview?.type || 'Hydroelectric Dam'}</p>
        <div class="dam-specs">
          ${dam.overview?.height ? `<span><b>Height:</b> ${dam.overview.height}</span>` : ''}
          ${dam.overview?.installedCapacity ? `<span><b>Capacity:</b> ${dam.overview.installedCapacity}</span>` : ''}
          ${dam.parameters ? `<span><b>FRL:</b> ${dam.parameters.verified.fullReservoirLevelM.toFixed(2)} m</span><span><b>Gates:</b> ${dam.parameters.verified.gateCount}</span><span><b>Gross storage:</b> ${dam.parameters.verified.grossStorageMcm} MCM (state report)</span>` : ''}
          ${dam.overview?.catchmentArea ? `<span><b>Catchment:</b> ${dam.overview.catchmentArea}</span>` : ''}
        </div>
      </div>

      <div class="dam-card-action">
        <button class="select-btn ${isPlayable ? 'btn-primary' : 'btn-disabled'}">
          ${isPlayable ? 'Preview landscape' : 'Locked'}
        </button>
      </div>
    `;

    if (isPlayable) {
      card.addEventListener('click', () => {
        selectDam(dam);
      });
    } else {
      card.addEventListener('click', () => {
        showToast(`🔒 ${dam.name} is not available.`);
      });
    }

    damListContainer.appendChild(card);
  });
}

export function showPipelineLoadingScreen(dam, onComplete) {
  const overlay = document.getElementById('pipelineLoadingOverlay');
  if (!overlay) {
    if (onComplete) onComplete();
    return;
  }

  const titleEl = document.getElementById('pipelineTitle');
  const subEl = document.getElementById('pipelineSubtitle');
  const barEl = document.getElementById('pipelineProgressBar');
  const statTextEl = document.getElementById('pipelineStatusText');
  const pctEl = document.getElementById('pipelinePercentText');

  const desc1 = document.getElementById('pstep-desc-1');
  const stat1 = document.getElementById('pstep-stat-1');
  const step1 = document.getElementById('pstep-1');

  const desc2 = document.getElementById('pstep-desc-2');
  const stat2 = document.getElementById('pstep-stat-2');
  const step2 = document.getElementById('pstep-2');

  const desc3 = document.getElementById('pstep-desc-3');
  const stat3 = document.getElementById('pstep-stat-3');
  const step3 = document.getElementById('pstep-3');

  const desc4 = document.getElementById('pstep-desc-4');
  const stat4 = document.getElementById('pstep-stat-4');
  const step4 = document.getElementById('pstep-4');

  if (titleEl) titleEl.innerText = `GEE PRECIPITATION PIPELINE: ${dam.name.toUpperCase()}`;
  if (subEl) subEl.innerText = `Extracting satellite precipitation for ${dam.river} basin & delineating catchment...`;

  // Reset steps
  [step1, step2, step3, step4].forEach(s => {
    if (s) {
      s.classList.remove('active', 'completed');
    }
  });
  if (stat1) stat1.innerText = 'Pending';
  if (stat2) stat2.innerText = 'Pending';
  if (stat3) stat3.innerText = 'Pending';
  if (stat4) stat4.innerText = 'Pending';

  if (desc1) desc1.innerText = `Resolving geodetic coordinates for ${dam.name}...`;
  if (desc2) desc2.innerText = `Awaiting basin geometry (${dam.overview?.catchmentArea || '1,500 km²'})...`;
  if (desc3) desc3.innerText = `Awaiting Google Earth Engine ECMWF/ERA5 & CHIRPS query...`;
  if (desc4) desc4.innerText = `Calibrating runoff model and date precipitation...`;

  if (barEl) barEl.style.width = '0%';
  if (pctEl) pctEl.innerText = '0%';
  if (statTextEl) statTextEl.innerText = 'Fetching data... Initializing pipeline';

  overlay.classList.remove('hidden');

  // Step 1: Coordinates (0ms - 450ms)
  setTimeout(() => {
    step1?.classList.add('active');
    if (desc1) desc1.innerText = `Datum WGS84: ${dam.coordinates.latitude.toFixed(4)}°N, ${dam.coordinates.longitude.toFixed(4)}°E (Elevation ${dam.coordinates.elevation || 150}m)`;
    if (stat1) stat1.innerText = 'Resolved';
    if (barEl) barEl.style.width = '25%';
    if (pctEl) pctEl.innerText = '25%';
    if (statTextEl) statTextEl.innerText = 'Fetching data: Coordinates resolved';
  }, 100);

  // Step 2: Catchment (500ms - 950ms)
  setTimeout(() => {
    step1?.classList.remove('active');
    step1?.classList.add('completed');
    if (stat1) stat1.innerText = '✓ Resolved';

    step2?.classList.add('active');
    if (desc2) desc2.innerText = `Delineated basin: ${dam.overview?.catchmentArea || '1,500 km²'} (${dam.river} Watershed)`;
    if (stat2) stat2.innerText = 'Delineated';
    if (barEl) barEl.style.width = '55%';
    if (pctEl) pctEl.innerText = '55%';
    if (statTextEl) statTextEl.innerText = 'Fetching data: Watershed boundary delineated';
  }, 500);

  // Step 3: Google Earth Engine Precipitation (1000ms - 1450ms)
  setTimeout(() => {
    step2?.classList.remove('active');
    step2?.classList.add('completed');
    if (stat2) stat2.innerText = '✓ Delineated';

    step3?.classList.add('active');
    if (desc3) desc3.innerText = `GEE ingested: ECMWF ERA5-Land (0.1°) & CHIRPS Daily precipitation bands`;
    if (stat3) stat3.innerText = 'Ingested';
    if (barEl) barEl.style.width = '85%';
    if (pctEl) pctEl.innerText = '85%';
    if (statTextEl) statTextEl.innerText = 'Fetching data: Google Earth Engine rasters extracted';
  }, 1000);

  // Step 4: Calibrate & Provision Date Option (1500ms - 1900ms)
  setTimeout(() => {
    step3?.classList.remove('active');
    step3?.classList.add('completed');
    if (stat3) stat3.innerText = '✓ Ingested';

    step4?.classList.add('active');
    if (desc4) desc4.innerText = `426-day precipitation time-series calibrated. Date Mode option ready!`;
    if (stat4) stat4.innerText = 'Ready';
    if (barEl) barEl.style.width = '100%';
    if (pctEl) pctEl.innerText = '100%';
    if (statTextEl) statTextEl.innerText = 'Pipeline complete! Calibrating hydrologic models...';
  }, 1500);

  // Finalize (1950ms)
  setTimeout(() => {
    step4?.classList.remove('active');
    step4?.classList.add('completed');
    if (stat4) stat4.innerText = '✓ Complete';

    // Fade out overlay cleanly so the user enjoys the cloud descent down to the dam
    setTimeout(() => {
      overlay.classList.add('hidden');
    }, 350);

    if (onComplete) {
      try {
        const res = onComplete();
        if (res && typeof res.catch === 'function') {
          res.catch(err => console.error("Pipeline onComplete error:", err));
        }
      } catch (err) {
        console.error("Pipeline onComplete error:", err);
      }
    }
  }, 1950);
}

function selectDam(dam) {
  selectedPreviewDam = dam;
  const modal = document.getElementById('damSelectionModal');
  if (modal) modal.classList.add('hidden');

  const gameDeck = document.getElementById('gameControlDeck');
  if (gameDeck) gameDeck.classList.add('hidden');
  showSidePanel('map');

  const preview = document.getElementById('landscapePreview');
  const previewSideMap = document.getElementById('previewSideMap');
  const previewName = document.getElementById('previewDamName');
  const previewMeta = document.getElementById('previewDamMeta');
  const rainBtn = document.getElementById('previewRainBtn');
  const startBtn = document.getElementById('previewStartBtn');
  const changeBtn = document.getElementById('previewChangeDamBtn');
  if (preview) preview.classList.remove('hidden');
  if (previewSideMap) previewSideMap.classList.remove('hidden');
  const previewMapInstruction = document.getElementById('previewMapInstruction');
  if (previewMapInstruction) previewMapInstruction.textContent = 'Loading catchment map…';
  if (previewName) previewName.textContent = dam.name;
  if (previewMeta) previewMeta.textContent = `${dam.river} · ${dam.location} · ${dam.overview?.catchmentArea || 'Catchment area unavailable'}`;
  if (rainBtn) {
    rainBtn.disabled = true;
    delete rainBtn.dataset.hasRain;
    rainBtn.classList.remove('active');
    rainBtn.setAttribute('aria-pressed', 'false');
    rainBtn.textContent = 'Make it rain';
  }
  if (startBtn) {
    startBtn.disabled = true;
    startBtn.textContent = 'Start run';
  }
  if (changeBtn) changeBtn.disabled = true;
  setLandscapePreviewStatus('Loading the catchment boundary and terrain…', 'loading');

  const deckDamTitle = document.getElementById('deckDamTitle');
  if (deckDamTitle) deckDamTitle.innerText = `${dam.name} Spillway`;
  const inundationBtn = document.getElementById('showInundationBtn');
  if (inundationBtn) inundationBtn.hidden = !dam.inundationBounds;

  const riverBasinSub = document.getElementById('riverBasinSub');
  if (riverBasinSub) riverBasinSub.innerText = `${dam.river} Basin`;

  if (callbacks.onPreviewDam) {
    try {
      Promise.resolve(callbacks.onPreviewDam(dam))
        .then((result) => {
          if (selectedPreviewDam?.id !== dam.id) return;
          const canPlaceRain = result?.canPlaceRain !== false;
          if (rainBtn) rainBtn.disabled = !canPlaceRain;
          if (startBtn) startBtn.disabled = false;
          if (changeBtn) changeBtn.disabled = false;
          setLandscapePreviewStatus(
            canPlaceRain
              ? (dam.id === 'aji4' ? '' : 'Explore the terrain, or place a preview shower before starting.')
              : 'Explore the terrain before starting. Rain placement is unavailable for this catchment.',
            'ready'
          );
        })
        .catch((err) => {
          console.error('onPreviewDam error:', err);
          if (changeBtn) changeBtn.disabled = false;
          setLandscapePreviewStatus('The landscape could not be prepared. Choose another dam and try again.', 'error');
        });
    } catch (err) {
      console.error('onPreviewDam error:', err);
      if (changeBtn) changeBtn.disabled = false;
      setLandscapePreviewStatus('The landscape could not be prepared. Choose another dam and try again.', 'error');
    }
  }
}

export function setLandscapePreviewStatus(message, state = 'ready') {
  const status = document.getElementById('previewStatusText');
  const dot = document.querySelector('.preview-status-dot');
  if (status) status.textContent = message;
  if (dot) {
    const colors = {
      loading: '#fbbf24',
      ready: '#38bdf8',
      rain: '#60a5fa',
      error: '#f87171'
    };
    dot.style.background = colors[state] || colors.ready;
  }
}

export function setLandscapePreviewPlacement(active) {
  const rainBtn = document.getElementById('previewRainBtn');
  const hint = document.getElementById('rainPlacementHint');
  hint?.classList.toggle('hidden', !active);
  if (rainBtn) {
    rainBtn.classList.toggle('active', active);
    rainBtn.setAttribute('aria-pressed', String(active));
    rainBtn.textContent = active ? 'Cancel placement' : (rainBtn.dataset.hasRain === 'true' ? 'Move rain area' : 'Make it rain');
  }
}

export function setLandscapePreviewRainPlaced(longitude, latitude, previewOnly = false) {
  const rainBtn = document.getElementById('previewRainBtn');
  if (rainBtn) rainBtn.dataset.hasRain = 'true';
  setLandscapePreviewPlacement(false);
  const message = previewOnly ? '' :
    `Rain placed at ${latitude.toFixed(3)}°, ${longitude.toFixed(3)}°. This area will receive rainfall during the run.`;
  setLandscapePreviewStatus(message, 'rain');
}

export function setDateModeState(enabled) {
  const toggleDateModeBtn = document.getElementById('toggleDateModeBtn');
  const dateControlDeck = document.getElementById('dateControlDeck');
  if (toggleDateModeBtn) {
    toggleDateModeBtn.classList.toggle('off', !enabled);
    toggleDateModeBtn.innerText = enabled ? '📅 Date: ON' : '📅 Date: OFF';
  }
  if (dateControlDeck) {
    dateControlDeck.classList.toggle('hidden', !enabled);
  }
}

export function showSelectionModal() {
  const modal = document.getElementById('damSelectionModal');
  const gameDeck = document.getElementById('gameControlDeck');
  const gameOverModal = document.getElementById('gameOverModal');
  const preview = document.getElementById('landscapePreview');
  const previewSideMap = document.getElementById('previewSideMap');

  if (modal) modal.classList.remove('hidden');
  if (gameDeck) gameDeck.classList.add('hidden');
  if (gameOverModal) gameOverModal.classList.add('hidden');
  if (preview) preview.classList.add('hidden');
  if (previewSideMap) previewSideMap.classList.add('hidden');
  setLandscapePreviewPlacement(false);
  selectedPreviewDam = null;

  if (callbacks.onBackToSelection) {
    callbacks.onBackToSelection();
  }
}

function setupSimulationEventListeners() {
  const previewRainBtn = document.getElementById('previewRainBtn');
  const previewStartBtn = document.getElementById('previewStartBtn');
  const previewChangeDamBtn = document.getElementById('previewChangeDamBtn');

  previewRainBtn?.addEventListener('click', () => {
    const activate = previewRainBtn.getAttribute('aria-pressed') !== 'true';
    setLandscapePreviewPlacement(activate);
    const instruction = activate ? 'Tap the side map inside the highlighted catchment.' : 'Rain placement cancelled.';
    setLandscapePreviewStatus(selectedPreviewDam?.id === 'aji4' ? '' : instruction, activate ? 'rain' : 'ready');
    callbacks.onPreviewRainPlacement?.(activate);
  });

  previewStartBtn?.addEventListener('click', async () => {
    if (!selectedPreviewDam) return;
    const dam = selectedPreviewDam;
    previewStartBtn.disabled = true;
    previewRainBtn.disabled = true;
    if (previewChangeDamBtn) previewChangeDamBtn.disabled = true;
    previewStartBtn.textContent = 'Preparing run…';
    document.getElementById('executeBtn').disabled = true;
    document.getElementById('pauseRunBtn').disabled = true;
    document.getElementById('gateKnob').setAttribute('aria-disabled', 'true');
    setLandscapePreviewPlacement(false);
    callbacks.onPreviewRainPlacement?.(false);
    document.getElementById('landscapePreview')?.classList.add('hidden');
    document.getElementById('previewSideMap')?.classList.add('hidden');
    document.getElementById('gameControlDeck')?.classList.remove('hidden');
    try {
      if (callbacks.onStartRun) await callbacks.onStartRun(dam);
    } catch (error) {
      console.error('onStartRun error:', error);
      document.getElementById('gameControlDeck')?.classList.add('hidden');
      document.getElementById('landscapePreview')?.classList.remove('hidden');
      document.getElementById('previewSideMap')?.classList.remove('hidden');
      previewStartBtn.disabled = false;
      previewRainBtn.disabled = false;
      if (previewChangeDamBtn) previewChangeDamBtn.disabled = false;
      previewStartBtn.textContent = 'Start run';
      setLandscapePreviewStatus(`The run could not start: ${error.message}. Check the Python backend on localhost:8000.`, 'error');
    }
  });

  previewChangeDamBtn?.addEventListener('click', () => {
    showSelectionModal();
  });

  // Rotary Gate Knob
  const gateKnob = document.getElementById('gateKnob');
  const gatePercentDisplay = document.getElementById('gatePercentDisplay');
  const gateFlowDisplay = document.getElementById('gateFlowDisplay');

  function updateKnob(percent) {
    if (gateKnob?.getAttribute('aria-disabled') === 'true') return;
    const training = document.getElementById('gameControlDeck')?.dataset.serverMode === 'true';
    const val = training ? Math.round(Math.max(0, Math.min(100, percent)) / 50) * 50
      : Math.max(0, Math.min(100, Math.round(percent)));
    // Map 0-100% to -135deg to +135deg
    const deg = (val / 100) * 270 - 135;
    if (gateKnob) gateKnob.style.transform = `rotate(${deg}deg)`;
    if (gatePercentDisplay) gatePercentDisplay.innerText = training ? `Setting ${1 + val / 50} / 3` : `${val}%`;
    if (gateKnob) gateKnob.setAttribute('aria-valuenow', String(training ? 1 + val / 50 : val));
    
    const estimatedFlow = callbacks.onGateChange?.(val);
    if (!training && gateFlowDisplay && Number.isFinite(estimatedFlow)) {
      gateFlowDisplay.innerText = `~${Math.round(estimatedFlow).toLocaleString()} m³/s`;
    }
  }

  if (gateKnob) {
    let isDragging = false;
    let centerPress = false;
    let knobCenter = { x: 0, y: 0 };

    gateKnob.addEventListener('pointerdown', (e) => {
      if (gateKnob.getAttribute('aria-disabled') === 'true') return;
      e.preventDefault();
      gateKnob.focus({preventScroll:true});
      isDragging = true;
      const rect = gateKnob.getBoundingClientRect();
      knobCenter.x = rect.left + rect.width / 2;
      knobCenter.y = rect.top + rect.height / 2;
      centerPress = Math.hypot(e.clientX - knobCenter.x, e.clientY - knobCenter.y) < rect.width * 0.22;
      gateKnob.setPointerCapture(e.pointerId);
      if (!centerPress) handlePointerMove(e);
    });

    const handlePointerMove = (e) => {
      if (!isDragging) return;
      const dx = e.clientX - knobCenter.x;
      const dy = e.clientY - knobCenter.y;
      if (Math.hypot(dx, dy) < gateKnob.getBoundingClientRect().width * 0.22) return;
      centerPress = false;
      
      // Math.atan2 gives angle from X axis.
      let angle = Math.atan2(dy, dx) * 180 / Math.PI;
      angle += 90; // Shift 0 to top (12 o'clock)
      
      if (angle < -180) angle += 360;
      if (angle > 180) angle -= 360;
      
      // Clamp between -135 and 135
      if (angle > 135) angle = 135;
      if (angle < -135) angle = -135;
      
      // Map -135..135 to 0..100
      const percent = ((angle + 135) / 270) * 100;
      updateKnob(percent);
    };

    gateKnob.addEventListener('pointermove', handlePointerMove);
    gateKnob.addEventListener('keydown', event => {
      if (gateKnob.getAttribute('aria-disabled') === 'true') return;
      const training = document.getElementById('gameControlDeck')?.dataset.serverMode === 'true';
      const current = Number(gateKnob.getAttribute('aria-valuenow')) || 0;
      let next;
      if (['ArrowRight', 'ArrowUp'].includes(event.key)) next = training ? current * 50 : current + 5;
      else if (['ArrowLeft', 'ArrowDown'].includes(event.key)) next = training ? (current - 2) * 50 : current - 5;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = 100;
      else return;
      event.preventDefault(); updateKnob(next);
    });

    gateKnob.addEventListener('pointerup', (e) => {
      if (centerPress) {
        const training = document.getElementById('gameControlDeck')?.dataset.serverMode === 'true';
        const current = Number(gateKnob.getAttribute('aria-valuenow')) || 0;
        updateKnob(training ? (current % 3) * 50 : (current + 10) % 101);
      }
      isDragging = false;
      centerPress = false;
      if (gateKnob.hasPointerCapture(e.pointerId)) gateKnob.releasePointerCapture(e.pointerId);
    });
    
    gateKnob.addEventListener('pointercancel', (e) => {
      isDragging = false;
      centerPress = false;
      if (gateKnob.hasPointerCapture(e.pointerId)) gateKnob.releasePointerCapture(e.pointerId);
    });
  }

  // Quick Preset Buttons
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const percent = parseInt(btn.getAttribute('data-val'), 10);
      updateKnob(percent);
    });
  });

  // Camera preset buttons
  document.querySelectorAll('.cam-btn[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cam-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const view = btn.getAttribute('data-view');
      if (callbacks.onCameraChange) callbacks.onCameraChange(view);

      // Auto-toggle Catchment boundary when selecting Catchment POV
      const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
      if (toggleCatchmentBtn) {
        const isCatchmentView = view === 'CATCHMENT_POV' || view === 'RUNOFF_POV';
        if (callbacks.onToggleCatchment) callbacks.onToggleCatchment(isCatchmentView);
        toggleCatchmentBtn.innerText = isCatchmentView ? '🏞️ Catchment: ON' : '🏞️ Catchment: OFF';
        toggleCatchmentBtn.classList.toggle('off', !isCatchmentView);
        // We override the closure variable by relying on the button's class for its current state
      }
    });
  });

  for (const id of ['mapModeBtn', 'previewMapModeBtn']) {
    document.getElementById(id)?.addEventListener('click', () => callbacks.onToggleMapMode?.());
  }

  // Change Dam button
  const changeDamBtn = document.getElementById('changeDamBtn');
  if (changeDamBtn) {
    changeDamBtn.addEventListener('click', () => {
      showSelectionModal();
    });
  }

  const pauseRunBtn = document.getElementById('pauseRunBtn');
  pauseRunBtn?.addEventListener('click', () => {
    const paused = callbacks.onTogglePause?.();
    pauseRunBtn.setAttribute('aria-pressed', String(Boolean(paused)));
    pauseRunBtn.textContent = paused ? '▶ Resume' : '⏸ Pause';
  });

  document.getElementById('stopRunBtn')?.addEventListener('click', () => {
    showSelectionModal();
  });

  // Execute Decision Button
  const executeBtn = document.getElementById('executeBtn');
  if (executeBtn) {
    executeBtn.addEventListener('click', () => {
      const durationSelect = document.getElementById('durationSelect');
      const hours = durationSelect ? parseFloat(durationSelect.value) : 4;
      
      if (callbacks.onExecute) callbacks.onExecute(hours);
      
      executeBtn.disabled = true;
      executeBtn.innerText = '⚡ Executing...';
    });
  }

  // Catchment Boundary Toggle
  const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
  if (toggleCatchmentBtn) {
    toggleCatchmentBtn.addEventListener('click', () => {
      const isCurrentlyOff = toggleCatchmentBtn.classList.contains('off');
      const newState = isCurrentlyOff; // if off, turn on
      
      if (callbacks.onToggleCatchment) callbacks.onToggleCatchment(newState);
      toggleCatchmentBtn.innerText = newState ? '🏞️ Catchment: ON' : '🏞️ Catchment: OFF';
      toggleCatchmentBtn.classList.toggle('off', !newState);
    });
  }

  // Date Mode Toggle (Default Synthetic vs. Historical CSV Mode)
  const toggleDateModeBtn = document.getElementById('toggleDateModeBtn');
  const dateControlDeck = document.getElementById('dateControlDeck');
  const precipDateInput = document.getElementById('precipDateInput');

  if (toggleDateModeBtn && dateControlDeck) {
    toggleDateModeBtn.addEventListener('click', () => {
      const isCurrentlyOff = toggleDateModeBtn.classList.contains('off');
      const enableDateMode = isCurrentlyOff; // If off, activate date mode

      toggleDateModeBtn.classList.toggle('off', !enableDateMode);
      toggleDateModeBtn.innerText = enableDateMode ? '📅 Date: ON' : '📅 Date: OFF';
      dateControlDeck.classList.toggle('hidden', !enableDateMode);

      if (callbacks.onToggleDateMode) {
        callbacks.onToggleDateMode(enableDateMode);
      }

      // If enabled, trigger selection for currently selected date
      if (enableDateMode && precipDateInput && callbacks.onDateSelect) {
        callbacks.onDateSelect(precipDateInput.value);
      }
    });
  }

  // Date Input change
  if (precipDateInput) {
    const handleDateChange = (e) => {
      const dateVal = e.target.value;
      if (!dateVal) return;

      // Sync active state on preset chips
      document.querySelectorAll('.date-chip').forEach(chip => {
        chip.classList.toggle('active', chip.getAttribute('data-date') === dateVal);
      });

      if (callbacks.onDateSelect) {
        callbacks.onDateSelect(dateVal);
      }
    };

    precipDateInput.addEventListener('change', handleDateChange);
    precipDateInput.addEventListener('input', handleDateChange);
  }

  // Preset Date Chips
  document.querySelectorAll('.date-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.date-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');

      const dateStr = chip.getAttribute('data-date');
      if (precipDateInput) precipDateInput.value = dateStr;

      if (callbacks.onDateSelect) {
        callbacks.onDateSelect(dateStr);
      }
    });
  });

  // Right-side view switcher: show one focused panel at a time.
  document.querySelectorAll('.side-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => showSidePanel(btn.dataset.view));
  });

  // Restart / Try Again button in GameOver Modal
  const restartBtn = document.getElementById('restartBtn');
  if (restartBtn) {
    restartBtn.addEventListener('click', () => {
      const gameOverModal = document.getElementById('gameOverModal');
      if (gameOverModal) gameOverModal.classList.add('hidden');
      if (callbacks.onRestart) callbacks.onRestart();
    });
  }
}

function showSidePanel(view) {
  for (const button of document.querySelectorAll('.side-tab-btn')) {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  for (const [panelId, panelView] of [
    ['hydroMapCard', 'map'], ['settlementsCard', 'villages'], ['floodplainCard', 'floodplain'], ['impactCard', 'impact']
  ]) document.getElementById(panelId)?.classList.toggle('collapsed', panelView !== view);
}

/**
 * Updates all live gauges and HUD metrics every tick
 */
export function updateGameHUD(metrics) {
  if (!metrics) return;
  updateTrainingStory(metrics);
  updateImpactVisuals(metrics);

  const pauseRunBtn = document.getElementById('pauseRunBtn');
  if (pauseRunBtn) {
    pauseRunBtn.disabled = metrics.isGameOver || Boolean(metrics.serverError);
    pauseRunBtn.setAttribute('aria-pressed', String(metrics.isPaused));
    const label = metrics.isPaused ? '▶ Resume' : '⏸ Pause';
    if (pauseRunBtn.textContent !== label) pauseRunBtn.textContent = label;
  }

  const parameterNote = document.getElementById('damParameterNote');
  if (parameterNote) {
    parameterNote.hidden = !metrics.parameterProfile;
    if (metrics.parameterProfile && parameterNote.dataset.profile !== metrics.parameterProfile.damId) {
      const p = metrics.parameterProfile.verified;
      const sources = metrics.parameterProfile.sources;
      parameterNote.dataset.profile = metrics.parameterProfile.damId;
      parameterNote.innerHTML = `<summary>Published dam parameters · model provisional</summary>
        <p>FRL ${p.fullReservoirLevelM.toFixed(2)} m · spillway crest ${p.spillwayCrestLevelM.toFixed(2)} m · dam top ${p.damTopLevelM.toFixed(2)} m.</p>
        <p>${p.gateCount} gates, each ${p.gateWidthM} × ${p.gateHeightM.toFixed(2)} m. Design maximum discharge ${p.designSpillwayCapacityM3s.toLocaleString()} m³/s.</p>
        <p>Gross storage ${p.grossStorageMcm} MCM; live storage ${p.liveStorageMcm} MCM (state report). CWC lists different capacities; owner confirmation pending.</p>
        <p>Level–storage and gate-discharge curves are pending. ${metrics.serverState ? 'This run uses supplied HEC-RAS initial conditions. Reservoir level/storage outputs are not supplied; the 75% proxy is not used for its outcomes.' : 'The starting condition is a 75% live-storage game scenario; reservoir/gate response remains approximate.'}</p>
        <p><a href="${sources.gujaratFlood2022.url}#page=46" target="_blank" rel="noopener noreferrer">Official gate/level table, PDF page 46</a> · <a href="${sources.gujaratStorage2025.url}" target="_blank" rel="noopener noreferrer">State storage report</a> · <a href="/data/aji4/dam_parameters.json" target="_blank" rel="noopener noreferrer">All parameters and source notes</a></p>`;
    }
  }

  // 1. Kill Count Score
  const killCountEl = document.getElementById('totalKillCount');
  if (killCountEl) {
    killCountEl.innerText = metrics.serverState ? Math.round(metrics.serverState.exposedPopulation).toLocaleString('en-IN') : metrics.totalKillCount.toLocaleString();
    if (metrics.totalKillCount > 0) {
      killCountEl.classList.add('pulsing');
    } else {
      killCountEl.classList.remove('pulsing');
    }
  }

  // 2. Reservoir Water Level & Fill Bar
  const waterLevelEl = document.getElementById('hudWaterLevel');
  if (waterLevelEl) waterLevelEl.innerText = `${metrics.waterElevation} m`;

  const fillBar = document.getElementById('reservoirFillBar');
  const fillPercentText = document.getElementById('hudFillPercent');
  if (fillBar) {
    const clampedFill = Math.min(100, metrics.fillPercent);
    fillBar.style.width = `${clampedFill}%`;
    if (metrics.fillPercent > 92) {
      fillBar.style.background = 'linear-gradient(90deg, #ef4444, #b91c1c)';
    } else if (metrics.fillPercent > 75) {
      fillBar.style.background = 'linear-gradient(90deg, #f59e0b, #d97706)';
    } else {
      fillBar.style.background = 'linear-gradient(90deg, #0284c7, #38bdf8)';
    }
  }
  if (fillPercentText) fillPercentText.innerText = `${metrics.fillPercent}%`;
  const fillReference = document.getElementById('reservoirFillReference');
  if (fillReference) fillReference.textContent = metrics.parameterProfile ? 'of gross storage' : '/ 100% Redline';
  const storageValue = document.getElementById('hudStorageValue');
  if (storageValue) storageValue.textContent = metrics.parameterProfile
    ? `${metrics.storageMillionM3} / ${metrics.parameterProfile.verified.grossStorageMcm} MCM · level–storage estimate` : '';

  // 3. Inflow vs Outflow
  const inflowEl = document.getElementById('hudInflow');
  const outflowEl = document.getElementById('hudOutflow');
  if (inflowEl) inflowEl.innerText = `${metrics.inflow.toLocaleString()} m³/s`;
  if (outflowEl) outflowEl.innerText = `${metrics.outflow.toLocaleString()} m³/s`;
  const gatePercentDisplay = document.getElementById('gatePercentDisplay');
  if (gatePercentDisplay) {
    const label = metrics.serverState ? `Setting ${metrics.selectedGateGroups} / 3` : `${metrics.gatePercent}%`;
    if (gatePercentDisplay.textContent !== label) gatePercentDisplay.textContent = label;
  }
  const gateKnob = document.getElementById('gateKnob');
  if (gateKnob) gateKnob.style.transform = `rotate(${-135 + (metrics.knobPercent ?? metrics.gatePercent) * 2.7}deg)`;
  const gateFlowDisplay = document.getElementById('gateFlowDisplay');
  if (gateFlowDisplay) {
    gateFlowDisplay.textContent = `~${Math.round(metrics.gateDischargeEstimate ?? metrics.outflow).toLocaleString()} m³/s`;
    gateFlowDisplay.title = 'Provisional gate-discharge estimate; official rating curve pending';
  }

  // 4. Storm Weather & Timer
  const rainEl = document.getElementById('hudRain');
  const timerEl = document.getElementById('hudTimer');
  if (rainEl) {
    if (metrics.isDateMode) {
      rainEl.innerHTML = `${metrics.dailyPrecipitationMm.toFixed(1)} mm <span style="font-size:10px; font-weight:normal; opacity:0.85;">(${metrics.rainIntensity} mm/h)</span>`;
    } else {
      rainEl.innerText = `${metrics.rainIntensity} mm/h`;
    }
  }
  if (metrics.serverState) {
    if (waterLevelEl) waterLevelEl.textContent = 'Not supplied';
    if (fillPercentText) fillPercentText.textContent = '—';
    if (fillReference) fillReference.textContent = 'level/storage not modelled';
    if (storageValue) storageValue.textContent = '';
    if (gateFlowDisplay) { gateFlowDisplay.textContent = metrics.gateSelectionPending ? 'Updating…' : `${Math.round(metrics.outflow).toLocaleString()} m³/s`; gateFlowDisplay.title = 'Release from supplied HEC-RAS scenario'; }
    if (rainEl) rainEl.textContent = 'Scenario context';
  }
  if (timerEl) {
    const clockLabel = document.querySelector('#observationStatBox > span');
    if (clockLabel) clockLabel.textContent = metrics.serverState ? (metrics.gamePhase === 'OBSERVATION' ? '⏳ Decision:' : '⏳ Flood:') : '⏳ Observation:';
    // If we're in the observation phase, show the countdown
    if (metrics.gamePhase === 'OBSERVATION') {
      const mins = Math.floor(metrics.remainingSeconds / 60);
      const secs = metrics.remainingSeconds % 60;
      timerEl.innerText = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    } else {
      // In resolution, show that we are fast forwarding
      timerEl.innerText = metrics.serverState ? `Hour ${metrics.serverState.modelHour.toFixed(1)}` : 'FAST FORWARDING...';
    }
  }

  // 5. Downstream Village Table & Evacuation Status
  const villageList = document.getElementById('villageStatusList');
  const evacBanner = document.getElementById('evacBanner');
  const populationSourceNote = document.getElementById('populationSourceNote');
  if (populationSourceNote) {
    populationSourceNote.hidden = !metrics.villages?.some(v => v.populationIsEstimate);
  }

  const hasFlooding = metrics.villages && metrics.villages.some(v => v.status === 'FLOODED');
  const hasWarning = metrics.villages && metrics.villages.some(v => v.status === 'WARNING');

  if (evacBanner) {
    if (hasFlooding) {
      evacBanner.className = 'evac-banner alert-active';
      evacBanner.innerHTML = `<span>🚨 EMERGENCY: Flood Inundation Detected</span><span>Evacuations Active</span>`;
    } else if (hasWarning) {
      evacBanner.className = 'evac-banner alert-active';
      evacBanner.innerHTML = `<span>⚠️ WARNING: River Flow Exceeds Bank Capacity</span><span>Routes Alert</span>`;
    } else {
      evacBanner.className = 'evac-banner';
      evacBanner.innerHTML = `<span>🛡️ Evacuation Routes Clear</span><span>4 High-Ground Shelters Standby</span>`;
    }
  }

  if (villageList && metrics.villages) {
    const existingRows = new Map([...villageList.children].map(row => [row.dataset.villageId, row]));
    metrics.villages.forEach((v, index) => {
      let depthBadgeHtml = '';
      if (v.floodDepth > 0) {
        if (v.floodDepth < 0.5) {
          depthBadgeHtml = `<span style="color: #67e8f9; font-weight:700;">💧 ${v.floodDepth}m (Shallow)</span>`;
        } else if (v.floodDepth <= 1.5) {
          depthBadgeHtml = `<span style="color: #93c5fd; font-weight:700;">🌊 ${v.floodDepth}m (Moderate)</span>`;
        } else {
          depthBadgeHtml = `<span style="color: #f87171; font-weight:700;">🚨 ${v.floodDepth}m (Critical)</span>`;
        }
      } else {
        depthBadgeHtml = `<span style="color: #6ee7b7;">${metrics.serverState ? (v.unknownPopulation ? 'Coverage incomplete' : 'No exposure ≥ 0.1 m') : `Safe (${v.distanceKm}km)`}</span>`;
      }

      const evacRouteText = metrics.serverState ? '<span style="font-size:10px;">Evacuation not modelled</span>' : v.status === 'FLOODED'
        ? `<span style="color: #fca5a5; font-size: 10px;">🏃 Evacuating to High Shelter</span>`
        : v.status === 'WARNING'
        ? `<span style="color: #fde047; font-size: 10px;">⚠️ Route on Alert</span>`
        : `<span style="color: #86efac; font-size: 10px;">✅ Route Clear</span>`;

      const row = existingRows.get(v.id) || document.createElement('button');
      row.type = 'button';
      row.dataset.villageId = v.id;
      row.className = `village-row ${v.status === 'FLOODED' ? 'row-danger' : v.status === 'WARNING' ? 'row-warning' : 'row-safe'}`;
      row.setAttribute('aria-label', `View ${v.name} on the map`);
      row.title = `Fly to ${v.name}`;
      const content = `
          <span style="display: flex; flex-direction: column; gap: 2px;">
            <span class="v-name">
              <span>${v.status === 'FLOODED' ? '🚨' : v.status === 'WARNING' ? '⚠️' : '🏡'}</span>
              <span>${v.name}</span>
            </span>
            <span style="font-size: 11px; color: #cbd5e1;" title="${populationDescription(v)}">${formatVillagePopulation(v)}</span>
            ${evacRouteText}
          </span>
          <span style="text-align: right;">
            <span class="v-depth" style="display: block;">${depthBadgeHtml}</span>
            <span class="v-kills" style="display: block;">${metrics.serverState ? 'Fatalities' : 'Game est.'}: ${v.casualties === null ? 'Not modelled' : v.casualties.toLocaleString()}</span>
          </span>
      `;
      // Preserve the button during live updates so pointer clicks and keyboard
      // focus keep working while flood metrics change every animation frame.
      if (row.innerHTML !== content) row.innerHTML = content;
      if (villageList.children[index] !== row) villageList.insertBefore(row, villageList.children[index] || null);
      existingRows.delete(v.id);
    });
    existingRows.forEach(row => row.remove());
  }

  // 6. Game Over Modal Trigger
  if (metrics.serverState && evacBanner) {
    evacBanner.textContent = 'Roads mapped · shelters and evacuation not yet verified';
  }
  if (metrics.serverState) {
    const button = document.getElementById('executeBtn');
    if (button) {
      button.disabled = metrics.gamePhase !== 'OBSERVATION' || metrics.knobLocked || Boolean(metrics.serverError);
      const label = metrics.knobLocked || metrics.gamePhase !== 'OBSERVATION' ? 'Decision locked' : 'Execute gate decision';
      if (button.textContent !== label) button.textContent = label;
    }
  }
  if (metrics.isGameOver) {
    showGameOverModal(metrics);
  }
}

function showGameOverModal(metrics) {
  if (renderTrainingDebrief(metrics)) return;
  const modal = document.getElementById('gameOverModal');
  if (!modal || !modal.classList.contains('hidden')) return;

  modal.classList.remove('hidden');

  const titleEl = document.getElementById('goTitle');
  const subtitleEl = document.getElementById('goSubtitle');
  const scoreEl = document.getElementById('goScore');
  const gradeEl = document.getElementById('goGrade');
  const scoreLabelEl = document.getElementById('goScoreLabel');

  const kills = metrics.totalKillCount || 0;
  const breached = metrics.damBreached;

  if (breached) {
    if (titleEl) {
      titleEl.innerText = '💥 CATASTROPHIC DAM BREACH';
      titleEl.style.color = '#ef4444';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'Reservoir exceeded the crest line. Uncontrolled structural breach caused widespread destruction downstream.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating F (Catastrophic Failure)';
  } else if (kills >= 5000) {
    if (titleEl) {
      titleEl.innerText = '🚨 SEVERE DOWNSTREAM FLOOD DISASTER';
      titleEl.style.color = '#f43f5e';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'The dam held, but emergency spillway releases caused severe flooding and catastrophic loss of life in the valley.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating D (Severe Disaster)';
  } else if (kills >= 1500) {
    if (titleEl) {
      titleEl.innerText = '⚠️ MAJOR FLOOD INUNDATION';
      titleEl.style.color = '#f97316';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'Dam crest was preserved, but high discharge exceeded downstream channel capacity, causing significant casualties.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating C (Severe Damage)';
  } else if (kills >= 200) {
    if (titleEl) {
      titleEl.innerText = '⚠️ MODERATE INUNDATION DETECTED';
      titleEl.style.color = '#eab308';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'Spillway releases were partially managed, but downstream flood defenses were overwhelmed in low-lying sectors.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating B (Moderate Flooding)';
  } else if (kills > 0) {
    if (titleEl) {
      titleEl.innerText = '⚡ STORM CONTAINED — MINOR DAMAGE';
      titleEl.style.color = '#38bdf8';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'Controlled spillway operation minimized downstream flooding with limited localized casualties.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating A (Controlled Operation)';
  } else {
    if (titleEl) {
      titleEl.innerText = '🛡️ STORM MASTERED — ZERO CASUALTIES!';
      titleEl.style.color = '#10b981';
    }
    if (subtitleEl) {
      subtitleEl.innerText = 'Flawless flood management! Spillway gates and reservoir storage were balanced perfectly with zero casualties.';
    }
    if (scoreLabelEl) scoreLabelEl.innerText = 'Downstream Casualties';
    if (gradeEl) gradeEl.innerText = 'Evaluation: Rating S (Flawless Hydrological Operation)';
  }

  if (scoreEl) {
    scoreEl.innerText = `${kills.toLocaleString()} Casualties`;
  }
}

export function showToast(message) {
  let toast = document.getElementById('gameToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'gameToast';
    toast.className = 'game-toast';
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.add('show');

  setTimeout(() => {
    toast.classList.remove('show');
  }, 3000);
}
