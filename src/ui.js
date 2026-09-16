import { DAMS_DATA } from './dam.js';

let callbacks = {};

export function initUI(options) {
  callbacks = options || {};

  renderDamSelectionModal();
  setupSimulationEventListeners();
}

function renderDamSelectionModal() {
  const damListContainer = document.getElementById('damList');
  if (!damListContainer) return;

  damListContainer.innerHTML = '';

  DAMS_DATA.forEach((dam) => {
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
          ${isPlayable ? 'Ready' : 'Coming Soon'}
        </span>
      </div>
      
      <div class="dam-card-body">
        <p class="dam-desc">${dam.alias} • ${dam.overview?.type || 'Hydroelectric Dam'}</p>
        <div class="dam-specs">
          ${dam.overview?.height ? `<span><b>Height:</b> ${dam.overview.height}</span>` : ''}
          ${dam.overview?.installedCapacity ? `<span><b>Capacity:</b> ${dam.overview.installedCapacity}</span>` : ''}
          ${dam.overview?.catchmentArea ? `<span><b>Catchment:</b> ${dam.overview.catchmentArea}</span>` : ''}
        </div>
      </div>

      <div class="dam-card-action">
        <button class="select-btn ${isPlayable ? 'btn-primary' : 'btn-disabled'}">
          ${isPlayable ? '▶ Launch Flood Operation' : 'Locked (Future Update)'}
        </button>
      </div>
    `;

    if (isPlayable) {
      card.addEventListener('click', () => {
        selectDam(dam);
      });
    } else {
      card.addEventListener('click', () => {
        showToast(`🔒 ${dam.name} is not available yet. Only Aji 4 Dam is playable.`);
      });
    }

    damListContainer.appendChild(card);
  });
}

function selectDam(dam) {
  const modal = document.getElementById('damSelectionModal');
  if (modal) modal.classList.add('hidden');

  const gameDeck = document.getElementById('gameControlDeck');
  if (gameDeck) gameDeck.classList.remove('hidden');

  const deckDamTitle = document.getElementById('deckDamTitle');
  if (deckDamTitle) deckDamTitle.innerText = `${dam.name} Spillway`;

  const riverBasinSub = document.getElementById('riverBasinSub');
  if (riverBasinSub) riverBasinSub.innerText = `${dam.river} Basin`;

  if (callbacks.onSelectDam) {
    callbacks.onSelectDam(dam);
  }
}

export function showSelectionModal() {
  const modal = document.getElementById('damSelectionModal');
  const gameDeck = document.getElementById('gameControlDeck');
  const gameOverModal = document.getElementById('gameOverModal');

  if (modal) modal.classList.remove('hidden');
  if (gameDeck) gameDeck.classList.add('hidden');
  if (gameOverModal) gameOverModal.classList.add('hidden');

  if (callbacks.onBackToSelection) {
    callbacks.onBackToSelection();
  }
}

function setupSimulationEventListeners() {
  // Rotary Gate Knob
  const gateKnob = document.getElementById('gateKnob');
  const gatePercentDisplay = document.getElementById('gatePercentDisplay');
  const gateFlowDisplay = document.getElementById('gateFlowDisplay');
  const MAX_Q = 8500; // max capacity in m³/s

  function updateKnob(percent) {
    const val = Math.max(0, Math.min(100, Math.round(percent)));
    // Map 0-100% to -135deg to +135deg
    const deg = (val / 100) * 270 - 135;
    if (gateKnob) gateKnob.style.transform = `rotate(${deg}deg)`;
    if (gatePercentDisplay) gatePercentDisplay.innerText = `${val}%`;
    
    // Calculate continuous 0-Q discharge
    const qValue = Math.round((val / 100) * MAX_Q);
    if (gateFlowDisplay) gateFlowDisplay.innerText = `${qValue.toLocaleString()} m³/s`;
    
    if (callbacks.onGateChange) callbacks.onGateChange(val);
  }

  if (gateKnob) {
    let isDragging = false;
    let knobCenter = { x: 0, y: 0 };

    gateKnob.addEventListener('pointerdown', (e) => {
      isDragging = true;
      const rect = gateKnob.getBoundingClientRect();
      knobCenter.x = rect.left + rect.width / 2;
      knobCenter.y = rect.top + rect.height / 2;
      gateKnob.setPointerCapture(e.pointerId);
      
      // Run move once to jump to clicked position immediately
      handlePointerMove(e);
    });

    const handlePointerMove = (e) => {
      if (!isDragging) return;
      const dx = e.clientX - knobCenter.x;
      const dy = e.clientY - knobCenter.y;
      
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

    gateKnob.addEventListener('pointerup', (e) => {
      isDragging = false;
      gateKnob.releasePointerCapture(e.pointerId);
    });
    
    gateKnob.addEventListener('pointercancel', (e) => {
      isDragging = false;
      gateKnob.releasePointerCapture(e.pointerId);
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
  document.querySelectorAll('.cam-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cam-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const view = btn.getAttribute('data-view');
      if (callbacks.onCameraChange) callbacks.onCameraChange(view);

      // Auto-toggle Catchment boundary when selecting Catchment POV
      const toggleCatchmentBtn = document.getElementById('toggleCatchmentBtn');
      if (toggleCatchmentBtn) {
        const isCatchmentView = (view === 'CATCHMENT_POV');
        if (callbacks.onToggleCatchment) callbacks.onToggleCatchment(isCatchmentView);
        toggleCatchmentBtn.innerText = isCatchmentView ? '🏞️ Catchment: ON' : '🏞️ Catchment: OFF';
        toggleCatchmentBtn.classList.toggle('off', !isCatchmentView);
        // We override the closure variable by relying on the button's class for its current state
      }
    });
  });

  // Change Dam button
  const changeDamBtn = document.getElementById('changeDamBtn');
  if (changeDamBtn) {
    changeDamBtn.addEventListener('click', () => {
      showSelectionModal();
    });
  }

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

/**
 * Updates all live gauges and HUD metrics every tick
 */
export function updateGameHUD(metrics) {
  if (!metrics) return;

  // 1. Kill Count Score
  const killCountEl = document.getElementById('totalKillCount');
  if (killCountEl) {
    killCountEl.innerText = metrics.totalKillCount.toLocaleString();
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

  // 3. Inflow vs Outflow
  const inflowEl = document.getElementById('hudInflow');
  const outflowEl = document.getElementById('hudOutflow');
  if (inflowEl) inflowEl.innerText = `${metrics.inflow.toLocaleString()} m³/s`;
  if (outflowEl) outflowEl.innerText = `${metrics.outflow.toLocaleString()} m³/s`;

  // 4. Storm Weather & Timer
  const rainEl = document.getElementById('hudRain');
  const timerEl = document.getElementById('hudTimer');
  if (rainEl) rainEl.innerText = `${metrics.rainIntensity} mm/h`;
  if (timerEl) {
    // If we're in the observation phase, show the countdown
    if (metrics.gamePhase === 'OBSERVATION') {
      const mins = Math.floor(metrics.remainingSeconds / 60);
      const secs = metrics.remainingSeconds % 60;
      timerEl.innerText = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    } else {
      // In resolution, show that we are fast forwarding
      timerEl.innerText = 'FAST FORWARDING...';
    }
  }

  // 5. Downstream Village Table & Evacuation Status
  const villageList = document.getElementById('villageStatusList');
  const evacBanner = document.getElementById('evacBanner');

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
    villageList.innerHTML = metrics.villages.map(v => {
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
        depthBadgeHtml = `<span style="color: #6ee7b7;">Safe (${v.distanceKm}km)</span>`;
      }

      const evacRouteText = v.status === 'FLOODED' 
        ? `<span style="color: #fca5a5; font-size: 10px;">🏃 Evacuating to High Shelter</span>`
        : v.status === 'WARNING'
        ? `<span style="color: #fde047; font-size: 10px;">⚠️ Route on Alert</span>`
        : `<span style="color: #86efac; font-size: 10px;">✅ Route Clear</span>`;

      return `
        <div class="village-row ${v.status === 'FLOODED' ? 'row-danger' : v.status === 'WARNING' ? 'row-warning' : 'row-safe'}">
          <div style="display: flex; flex-direction: column; gap: 2px;">
            <div class="v-name">
              <span>${v.status === 'FLOODED' ? '🚨' : v.status === 'WARNING' ? '⚠️' : '🏡'}</span>
              <span>${v.name}</span>
            </div>
            ${evacRouteText}
          </div>
          <div style="text-align: right;">
            <div class="v-depth">${depthBadgeHtml}</div>
            <div class="v-kills">${v.casualties > 0 ? `💀 ${v.casualties.toLocaleString()}` : '0 loss'}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  // 6. Game Over Modal Trigger
  if (metrics.isGameOver) {
    showGameOverModal(metrics);
  }
}

function showGameOverModal(metrics) {
  const modal = document.getElementById('gameOverModal');
  if (!modal || !modal.classList.contains('hidden')) return;

  modal.classList.remove('hidden');

  const titleEl = document.getElementById('goTitle');
  const subtitleEl = document.getElementById('goSubtitle');
  const scoreEl = document.getElementById('goScore');
  const gradeEl = document.getElementById('goGrade');

  if (metrics.damBreached) {
    if (titleEl) titleEl.innerText = '💥 CATASTROPHIC DAM OVERFLOW';
    if (subtitleEl) subtitleEl.innerText = 'The water exceeded the dam crest! The dam failed, wiping out downstream settlements.';
    if (titleEl) titleEl.style.color = '#ef4444';
  } else {
    if (titleEl) titleEl.innerText = '🎉 STORM SURVIVED!';
    if (subtitleEl) subtitleEl.innerText = 'You managed the spillway discharge and prevented dam overtopping.';
    if (titleEl) titleEl.style.color = '#10b981';
  }

  if (scoreEl) scoreEl.innerText = `${metrics.totalKillCount.toLocaleString()} Casualties`;

  let grade = 'S';
  if (metrics.damBreached) grade = 'F (Catastrophe)';
  else if (metrics.totalKillCount === 0) grade = 'S (Flawless Operation)';
  else if (metrics.totalKillCount < 500) grade = 'A (Minimal Loss)';
  else if (metrics.totalKillCount < 2500) grade = 'B (Moderate Flooding)';
  else grade = 'C (Severe Damage)';

  if (gradeEl) gradeEl.innerText = `Operator Rating: ${grade}`;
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
