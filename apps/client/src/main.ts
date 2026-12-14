import { GAME_CONSTANTS, type SimEvent } from '@hamster/shared';
import { GameEngine } from './core/gameEngine';
import {
  ColyseusRoomTransport,
  LocalCoopTransport,
  generateReadableRoomCode,
  normalizeRoomCode,
  type RoomLobbySnapshot,
} from './net/roomTransport';
import { AssetManager } from './render/assetManager';

const container = document.getElementById('canvas-container')!;
const hudDist = document.getElementById('hud-dist')!;
const hudScore = document.getElementById('hud-score')!;
const hudNuts = document.getElementById('hud-nuts')!;
const hudShields = document.getElementById('hud-shields')!;
const hudBiome = document.getElementById('hud-biome')!;
const hudRoom = document.getElementById('hud-room')!;
const hudSynergyText = document.getElementById('hud-synergy-text')!;
const hudSynergyFill = document.getElementById('hud-synergy-fill')!;
const eventToast = document.getElementById('event-toast')!;

const overlay = document.getElementById('overlay')!;
const modalTitle = document.getElementById('modal-title')!;
const modalDesc = document.getElementById('modal-desc')!;
const assetLoadingStatus = document.getElementById('asset-loading-status')!;
const entryControls = document.getElementById('entry-controls')!;
const onlineLobby = document.getElementById('online-lobby')!;
const lobbyStatus = document.getElementById('lobby-status')!;
const seatList = document.getElementById('seat-list')!;

const nicknameInput = document.getElementById('nickname-input') as HTMLInputElement;
const roomCodeInput = document.getElementById('room-code-input') as HTMLInputElement;
const btnRandomCode = document.getElementById('btn-random-code') as HTMLButtonElement;
const btnStartLocal = document.getElementById('btn-start-local') as HTMLButtonElement;
const btnJoinOnline = document.getElementById('btn-join-online') as HTMLButtonElement;
const btnToggleReady = document.getElementById('btn-toggle-ready') as HTMLButtonElement;
const btnSwapRoles = document.getElementById('btn-swap-roles') as HTMLButtonElement;
const btnCopyLink = document.getElementById('btn-copy-link') as HTMLButtonElement;
const btnLeaveRoom = document.getElementById('btn-leave-room') as HTMLButtonElement;

let activeOnline: ColyseusRoomTransport | null = null;
let engine: GameEngine | null = null;
let isJoiningOnline = false;
const assetManager = new AssetManager();

const urlRoom = new URLSearchParams(window.location.search).get('room');
if (urlRoom) {
  roomCodeInput.value = normalizeRoomCode(urlRoom);
}

let toastTimer = 0;
function showToast(text: string): void {
  eventToast.textContent = text;
  eventToast.style.opacity = '1';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    eventToast.style.opacity = '0';
  }, 1200);
}

const dots = Array.from({ length: GAME_CONSTANTS.MAX_SHIELD }, () =>
  hudShields.appendChild(document.createElement('div')));
let shields = -1;

function renderShieldDots(count: number): void {
  if (count === shields) return;
  shields = count;
  dots.forEach((dot, i) => { dot.className = i < count ? 'shield-dot' : 'shield-dot broken'; });
}

function updateText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function handleToastEvents(events: ReadonlyArray<SimEvent>): void {
  for (const ev of events) {
    if (ev.type === 'REFRACT_COMBO') showToast(`下砸折射连携 x${ev.value ?? 1}!`);
    else if (ev.type === 'GOLDEN_ACTIVATED') showToast('黄金疾风球！双人无敌冲刺 5 秒!');
    else if (ev.type === 'SHIELD_HIT') {
      showToast(`球壳受击！剩余护壳 ${ev.value ?? 0}/${GAME_CONSTANTS.MAX_SHIELD}`);
    } else if (ev.type === 'SHIELD_REPAIRED') showToast('收集坚果修复 1 层球壳!');
    else if (ev.type === 'OBSTACLE_SMASHED') showToast('破障成功 +180!');
  }
}

function createEngine(): GameEngine {
  return new GameEngine(
    container,
    {
      onHudUpdate: (state, biome) => {
        updateText(hudDist, String(Math.floor(state.z)));
        updateText(hudScore, String(state.score));
        updateText(hudNuts, String(state.nuts));
        updateText(hudBiome, biome.displayName);
        const percent = `${Math.floor(Math.min(100, state.synergy))}%`;
        updateText(hudSynergyText, percent);
        if (hudSynergyFill.style.width !== percent) hudSynergyFill.style.width = percent;
        renderShieldDots(state.shield);
      },
      onSimEvents: handleToastEvents,
      onGameOver: (finalState) => {
        if (activeOnline) return; // 联机模式由服务端 phase === 'FINISHED' 统一驱动弹窗
        modalTitle.textContent = '球壳碎裂 · 本局结算';
        modalDesc.textContent = `总里程 ${Math.floor(finalState.z)} 米 · 总得分 ${finalState.score} · 收集坚果 ${finalState.nuts} 颗。`;
        entryControls.classList.remove('hidden');
        onlineLobby.classList.add('hidden');
        overlay.classList.remove('hidden');
      },
    },
    assetManager
  );
}

async function bootstrap3DAssets(): Promise<void> {
  btnJoinOnline.disabled = true;
  btnStartLocal.disabled = true;
  assetLoadingStatus.textContent = '正在加载迷你芝士镇 3D 资产 (0/14)...';

  try {
    await assetManager.preloadAll((loaded, total) => {
      assetLoadingStatus.textContent = `正在加载迷你芝士镇 3D 资产 (${loaded}/${total})...`;
    });
    assetLoadingStatus.textContent = '3D 资产已就绪（Meshopt 压缩 · 14/14）';
    assetLoadingStatus.style.color = '#06d6a0';
  } catch (err) {
    console.warn('3D 资产加载异常，已切换基础几何体渲染:', err);
    assetLoadingStatus.textContent = '3D 模型加载失败，已自动切换基础渲染模式';
    assetLoadingStatus.style.color = '#ffb703';
  } finally {
    engine = createEngine();
    btnJoinOnline.disabled = false;
    btnStartLocal.disabled = false;
  }
}

void bootstrap3DAssets();

function renderOnlineLobby(snap: RoomLobbySnapshot): void {
  hudRoom.textContent = `${snap.roomCode} (${snap.localRole}鼠)`;

  if (snap.phase === 'RUNNING') {
    overlay.classList.add('hidden');
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    return;
  }

  overlay.classList.remove('hidden');
  entryControls.classList.add('hidden');
  onlineLobby.classList.remove('hidden');

  if (snap.phase === 'COUNTDOWN') {
    modalTitle.textContent = `房间 ${snap.roomCode} · 即将发车`;
    modalDesc.textContent = `3-2-1 同步倒计时中，做好配合准备！`;
    lobbyStatus.textContent = `发车倒计时：${Math.ceil(snap.countdownSec)} 秒`;
  } else if (snap.phase === 'PAUSED') {
    modalTitle.textContent = `房间 ${snap.roomCode} · 对局已暂停`;
    modalDesc.textContent = snap.pausedReason || '等待搭档重连中...';
    lobbyStatus.textContent = '重连成功后将从断点自动继续';
  } else if (snap.phase === 'FINISHED') {
    const st = activeOnline?.state;
    modalTitle.textContent = `房间 ${snap.roomCode} · 本局结算`;
    modalDesc.textContent = st
      ? `总里程 ${Math.floor(st.z)} 米 · 总得分 ${st.score} · 坚果 ${st.nuts} 颗。双方点准备即可原房再来一局！`
      : '双方点准备即可原房再来一局！';
    lobbyStatus.textContent = '等待双方准备重开';
  } else {
    modalTitle.textContent = `房间 ${snap.roomCode} · 双人准备大厅`;
    modalDesc.textContent = '让搭档输入相同房号加入；双方点击“准备”后立刻同步发车。';
    lobbyStatus.textContent =
      snap.players.length < 2 ? '等待第 2 位仓鼠搭档加入（1/2）...' : '已满 2 人，双方点准备即开跑！';
  }

  const selfPlayer = snap.players.find((p) => p.isSelf);
  const lockActions = snap.phase === 'COUNTDOWN' || snap.phase === 'PAUSED';
  btnToggleReady.disabled = lockActions;
  btnSwapRoles.disabled = lockActions;
  btnToggleReady.textContent =
    snap.phase === 'COUNTDOWN'
      ? `即将发车 (${Math.ceil(snap.countdownSec)}s)`
      : selfPlayer?.ready
        ? '取消准备'
        : '点击准备';

  seatList.innerHTML = '';
  for (const role of ['A', 'B'] as const) {
    const player = snap.players.find((p) => p.role === role);
    const card = document.createElement('div');
    card.className = `seat-card ${player?.ready ? 'ready' : ''}`;
    const roleLabel = role === 'A' ? '玩家 A（左右变道 + 冲刺）' : '玩家 B（弹跳 + 空中下砸）';
    if (player) {
      card.innerHTML = `
        <div style="font-weight:700;color:${role === 'A' ? '#4cc9f0' : '#ff9f1c'}">${roleLabel}</div>
        <div style="margin-top:6px;">${player.nickname}${player.isSelf ? '（你）' : ''}</div>
        <div style="margin-top:4px;font-size:12px;color:${player.ready ? '#06d6a0' : '#ccc'}">
          ${player.connected ? (player.ready ? '已准备' : '未准备') : '断线重连中...'}
        </div>
      `;
    } else {
      card.innerHTML = `
        <div style="font-weight:700;color:${role === 'A' ? '#4cc9f0' : '#ff9f1c'}">${roleLabel}</div>
        <div style="margin-top:8px;color:#999;">空位 · 等待输入房号 ${snap.roomCode}</div>
      `;
    }
    seatList.appendChild(card);
  }
}

btnRandomCode.addEventListener('click', () => {
  roomCodeInput.value = generateReadableRoomCode(4);
});

btnStartLocal.addEventListener('click', () => {
  if (!engine) return;
  activeOnline?.disconnect();
  activeOnline = null;
  const code = normalizeRoomCode(roomCodeInput.value) || 'LOCAL';
  hudRoom.textContent = `${code} (本地)`;
  overlay.classList.add('hidden');
  engine.startSession(new LocalCoopTransport(code));
});

btnJoinOnline.addEventListener('click', async () => {
  if (!engine || isJoiningOnline) return;
  const code = normalizeRoomCode(roomCodeInput.value);
  if (code.length < 4) {
    showToast('请输入 4~6 位房间号');
    return;
  }

  const apiBase =
    import.meta.env.VITE_SERVER_URL ??
    (import.meta.env.DEV ? 'http://localhost:2567' : window.location.origin);
  const nickname = nicknameInput.value.trim() || '仓鼠玩家';

  isJoiningOnline = true;
  btnJoinOnline.disabled = true;
  btnJoinOnline.textContent = '连接房间中...';
  btnJoinOnline.blur();

  try {
    activeOnline?.disconnect();
    activeOnline = null;
    let createdTransport: ColyseusRoomTransport | null = null;
    const transport = await ColyseusRoomTransport.connectByRoomCode(apiBase, code, nickname, {
      onLobbyChange: (snap) => {
        if (createdTransport && activeOnline && activeOnline !== createdTransport) return;
        renderOnlineLobby(snap);
      },
      onRoleChange: (role) => {
        if (createdTransport && activeOnline && activeOnline !== createdTransport) return;
        engine?.setLocalRole(role);
      },
      onRolesSwapped: (newRole) => {
        if (createdTransport && activeOnline && activeOnline !== createdTransport) return;
        showToast(
          `已互换角色！你现在是 ${newRole === 'A' ? '玩家 A（左右+冲刺）' : '玩家 B（弹跳+下砸）'}，请双方重新准备`
        );
      },
      onDisconnected: (reason) => {
        if (createdTransport && activeOnline !== createdTransport) return;
        activeOnline = null;
        entryControls.classList.remove('hidden');
        onlineLobby.classList.add('hidden');
        overlay.classList.remove('hidden');
        showToast(reason);
      },
    });
    createdTransport = transport;
    activeOnline = transport;
    engine.startSession(transport);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '无法连接联机服务端';
    showToast(msg);
  } finally {
    isJoiningOnline = false;
    btnJoinOnline.disabled = false;
    btnJoinOnline.textContent = '输入房号联机';
  }
});

btnToggleReady.addEventListener('click', () => {
  btnToggleReady.blur();
  activeOnline?.toggleReady();
});
btnSwapRoles.addEventListener('click', () => {
  btnSwapRoles.blur();
  activeOnline?.swapRoles();
});
btnCopyLink.addEventListener('click', async () => {
  const code = activeOnline?.session.roomCode ?? normalizeRoomCode(roomCodeInput.value);
  const shareUrl = `${window.location.origin}${window.location.pathname}?room=${code}`;
  await navigator.clipboard?.writeText(shareUrl).catch(() => {});
  showToast(`已复制邀请链接（房号 ${code}）`);
});
btnLeaveRoom.addEventListener('click', () => {
  activeOnline?.disconnect();
  activeOnline = null;
  entryControls.classList.remove('hidden');
  onlineLobby.classList.add('hidden');
  modalTitle.textContent = '双人共控仓鼠球 · 迷你芝士镇';
  modalDesc.textContent = '输入相同房号加入同一局，或直接同屏试玩。';
});
