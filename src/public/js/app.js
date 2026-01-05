// Main app entry point - Two-phase flow
import { State, setState } from './state.js';
import { streamPlan, streamBuild } from './api.js';
import { setConfig, updateTitle, updateFavicon, formatTime, notify, requestNotifications } from './ui.js';
import * as Timer from './timer.js';
import * as Form from './components/form.js';
import * as Status from './components/status.js';
import * as Results from './components/results.js';
import * as ErrorDisplay from './components/error.js';

// Current plan (stored between phases)
let currentPlan = null;

function updateUI(state, message) {
  updateTitle(state);
  updateFavicon(state);

  const examplesEl = document.getElementById('examples');

  if (state === State.SEARCHING) {
    Status.show(message);
    Results.hide();
    ErrorDisplay.hide();
    if (examplesEl) examplesEl.style.display = 'none';
  } else if (state === State.DONE) {
    Status.hide();
    if (examplesEl) examplesEl.style.display = 'none';
  } else if (state === State.ERROR) {
    Status.hide();
    Results.hide();
    ErrorDisplay.show(message);
    if (examplesEl) examplesEl.style.display = 'block';
  }
}

// Phase 1: Generate plan
async function handlePlan(query) {
  const { btn } = window.formElements;

  Form.disable(btn);
  setState(State.SEARCHING);
  updateUI(State.SEARCHING);
  Results.clear();
  Results.show();

  Timer.start((elapsed) => {
    const time = formatTime(elapsed);
    Status.updateTime(time);
    updateTitle('searching', time);
  });

  let totalIn = 0, totalOut = 0;
  currentPlan = null;

  try {
    for await (const chunk of streamPlan(query)) {
      if (chunk.type === 'status') {
        Status.updateText(chunk.message);
      } else if (chunk.type === 'usage') {
        totalIn += chunk.input;
        totalOut += chunk.output;
        Results.setUsage(totalIn + totalOut, totalIn * 0.25/1e6 + totalOut * 1.25/1e6);
      } else if (chunk.type === 'plan') {
        currentPlan = chunk.plan;
        const elapsed = Timer.stop();
        Results.setDuration(formatTime(elapsed));
        showPlan(chunk.plan);
      } else if (chunk.error) {
        throw new Error(chunk.error);
      }
    }
  } catch (err) {
    Timer.stop();
    setState(State.ERROR);
    updateUI(State.ERROR, err.message);
  } finally {
    Form.enable(btn);
  }
}

// Show plan and build button
function showPlan(plan) {
  Status.hide();

  if (!plan.canBuild) {
    // Can't build - show suggestions
    let html = `<div class="plan-result">
      <div class="plan-header">❌ ${plan.suggestion?.message || "We can't build this yet."}</div>`;

    if (plan.suggestion?.potentialMcps?.length) {
      html += `<div class="plan-suggestions">
        <p>Potential MCP servers that could enable this:</p>
        <ul>`;
      for (const mcp of plan.suggestion.potentialMcps) {
        html += `<li><strong>${mcp.name}</strong> (${mcp.package})<br><span class="mcp-desc">${mcp.description}</span></li>`;
      }
      html += `</ul></div>`;
    }
    html += `</div>`;

    Results.setHTML(html);
    setState(State.DONE);
    updateUI(State.DONE);
    return;
  }

  // Can build - show plan with confirm button
  const spec = plan.spec;
  const html = `<div class="plan-result">
    <div class="plan-header">✓ Ready to build</div>
    <div class="plan-details">
      <div class="plan-row"><span class="plan-label">Agent</span><span class="plan-value">${spec.displayName}</span></div>
      <div class="plan-row"><span class="plan-label">Approach</span><span class="plan-value">${plan.approach}</span></div>
      <div class="plan-row"><span class="plan-label">Capabilities</span><span class="plan-value">${plan.capabilities.join(', ')}</span></div>
    </div>
    ${plan.suggestion ? `<div class="plan-note">ℹ ${plan.suggestion.message}</div>` : ''}
    <button class="build-btn" id="buildBtn">Build Agent</button>
  </div>`;

  Results.setHTML(html);

  // Attach build handler
  document.getElementById('buildBtn').addEventListener('click', () => handleBuild());

  setState(State.DONE);
  updateTitle('ready');
  updateFavicon('ready');
}

// Phase 2: Build from plan
async function handleBuild() {
  if (!currentPlan || !currentPlan.canBuild) return;

  const buildBtn = document.getElementById('buildBtn');
  if (buildBtn) {
    buildBtn.disabled = true;
    buildBtn.textContent = 'Building...';
  }

  setState(State.SEARCHING);
  Status.show('Building agent...');
  Status.updateText('Creating GitHub repository...');

  Timer.start((elapsed) => {
    const time = formatTime(elapsed);
    Status.updateTime(time);
    updateTitle('building', time);
  });

  try {
    for await (const chunk of streamBuild(currentPlan)) {
      if (chunk.type === 'status') {
        Status.updateText(chunk.message);
      } else if (chunk.type === 'result') {
        const elapsed = Timer.stop();
        Status.hide();

        const html = `<div class="build-result">
          <div class="build-header">✓ Agent deployed!</div>
          <div class="build-links">
            <a href="${chunk.flyUrl}" target="_blank" class="build-link primary">${chunk.flyUrl}</a>
            <a href="${chunk.githubUrl}" target="_blank" class="build-link secondary">GitHub →</a>
          </div>
        </div>`;

        Results.setHTML(html);
        Results.setDuration(formatTime(elapsed));
        setState(State.DONE);
        updateUI(State.DONE);
        notify('Agent deployed!');
      } else if (chunk.error) {
        throw new Error(chunk.error);
      }
    }
  } catch (err) {
    Timer.stop();
    setState(State.ERROR);
    updateUI(State.ERROR, err.message);
  }
}

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', async () => {
  // Load config
  const config = await fetch('/config.json').then(r => r.json());

  // Set config on modules that need it
  setConfig(config);
  Form.setConfig(config);
  Status.setConfig(config);

  // Update header
  document.getElementById('agentName').textContent = config.name;
  document.getElementById('agentTagline').textContent = config.tagline;
  document.title = config.name;

  // Initialize components
  Status.init();
  Results.init();
  ErrorDisplay.init();

  window.formElements = Form.init(handlePlan);

  // Request notification permission on first input focus
  window.formElements.input.addEventListener('focus', requestNotifications, { once: true });

  // Example cards - click to fill prompt
  const examplesEl = document.getElementById('examples');
  if (examplesEl) {
    examplesEl.addEventListener('click', (e) => {
      const card = e.target.closest('.example-card');
      if (card) {
        window.formElements.input.value = card.dataset.prompt;
        window.formElements.input.focus();
      }
    });
  }
});
