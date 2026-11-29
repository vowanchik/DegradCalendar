const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const repository = 'vowanchik/DegradCalendar';
const releaseApi = `https://api.github.com/repos/${repository}/releases/latest`;
function newer(candidate, current) {
  const parse = (value) => /^(?:v)?(\d+)\.(\d+)\.(\d+)$/.exec(value)?.slice(1).map(Number);
  const a = parse(candidate),
    b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function releaseAsset(release, current) {
  if (release.draft || release.prerelease || !newer(release.tag_name, current)) return null;
  const version = release.tag_name.replace(/^v/, '');
  const name = `PartyUp-${version}-Windows.exe`;
  const asset = release.assets?.find((item) => item.name === name);
  const expected = `https://github.com/${repository}/releases/download/v${version}/${name}`;
  if (
    !asset ||
    asset.browser_download_url !== expected ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest || '') ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 512 * 1024 * 1024
  )
    throw new Error('В релизе нет проверенного Windows-файла с SHA-256.');
  return { version, url: expected, size: asset.size, sha256: asset.digest.slice(7) };
}
function createPortableUpdater({
  version,
  directory,
  executable,
  supported,
  enabled = true,
  onChange = () => {},
  fetcher = fetch,
  launch = spawn,
}) {
  let state = { version, supported, enabled, status: 'idle', progress: 0 };
  let pending, controller, initialTimer, interval;
  const downloaded = path.join(directory, 'PartyUp-update.exe');
  const partial = downloaded + '.partial';
  function update(value) {
    state = { ...state, ...value };
    onChange(state);
  }
  async function check() {
    if (!supported || pending) return pending || state;
    const signal = new AbortController();
    controller = signal;
    pending = (async () => {
      try {
        update({ status: 'checking', error: undefined, progress: 0 });
        const response = await fetcher(releaseApi, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PartyUp-Updater' },
          signal: AbortSignal.any([signal.signal, AbortSignal.timeout(20000)]),
        });
        if (response.status === 404) {
          update({ status: 'current', availableVersion: undefined });
          return state;
        }
        if (!response.ok) throw new Error('Не удалось проверить GitHub. Попробуйте позже.');
        const asset = releaseAsset(await response.json(), version);
        if (!asset) {
          update({ status: 'current', availableVersion: undefined });
          return state;
        }
        if (
          fs.existsSync(downloaded) &&
          fs.existsSync(path.join(directory, 'pending.json')) &&
          createHash('sha256').update(fs.readFileSync(downloaded)).digest('hex') === asset.sha256
        ) {
          fs.writeFileSync(
            path.join(directory, 'pending.json'),
            JSON.stringify({
              target: executable,
              source: downloaded,
              sha256: asset.sha256,
              version: asset.version,
              processId: process.pid,
            }),
          );
          update({ status: 'ready', availableVersion: asset.version, progress: 100 });
          return state;
        }
        fs.mkdirSync(directory, { recursive: true });
        update({ status: 'downloading', availableVersion: asset.version });
        const file = await fetcher(asset.url, {
          signal: AbortSignal.any([signal.signal, AbortSignal.timeout(10 * 60 * 1000)]),
        });
        if (!file.ok || !file.body) throw new Error('Не удалось скачать обновление.');
        if (
          file.url &&
          (new URL(file.url).protocol !== 'https:' ||
            ![
              'github.com',
              'release-assets.githubusercontent.com',
              'objects.githubusercontent.com',
            ].includes(new URL(file.url).hostname))
        )
          throw new Error('Неожиданный адрес загрузки обновления.');
        const hash = createHash('sha256');
        let bytes = 0;
        const fd = fs.openSync(partial, 'w');
        try {
          for await (const chunk of file.body) {
            bytes += chunk.length;
            if (bytes > asset.size) throw new Error('Размер обновления не совпадает с релизом.');
            hash.update(chunk);
            fs.writeSync(fd, chunk);
            const progress = Math.floor((bytes * 100) / asset.size);
            if (progress !== state.progress) update({ progress });
          }
        } finally {
          fs.closeSync(fd);
        }
        if (bytes !== asset.size || hash.digest('hex') !== asset.sha256)
          throw new Error('Контрольная сумма обновления не совпадает. Файл не будет установлен.');
        fs.renameSync(partial, downloaded);
        fs.writeFileSync(
          path.join(directory, 'pending.json'),
          JSON.stringify({
            target: executable,
            source: downloaded,
            sha256: asset.sha256,
            version: asset.version,
            processId: process.pid,
          }),
        );
        update({ status: 'ready', progress: 100 });
      } catch (error) {
        if (fs.existsSync(partial)) fs.unlinkSync(partial);
        update({
          status: signal.signal.aborted ? 'idle' : 'error',
          error: signal.signal.aborted ? undefined : error.message,
        });
      } finally {
        pending = undefined;
        controller = undefined;
      }
      return state;
    })();
    return pending;
  }
  function schedule() {
    clearTimeout(initialTimer);
    clearInterval(interval);
    if (!supported || !state.enabled) return;
    initialTimer = setTimeout(() => void check(), 20000);
    initialTimer.unref();
    interval = setInterval(() => void check(), 6 * 60 * 60 * 1000);
    interval.unref();
  }
  function setEnabled(value) {
    if (typeof value !== 'boolean') throw new Error('Неверная настройка обновлений');
    update({ enabled: value });
    if (!value) controller?.abort();
    schedule();
    return state;
  }
  async function apply() {
    if (state.status !== 'ready' || !supported) throw new Error('Обновление ещё не готово.');
    const metadata = JSON.parse(fs.readFileSync(path.join(directory, 'pending.json'), 'utf8'));
    if (
      metadata.target !== executable ||
      metadata.source !== downloaded ||
      !fs.existsSync(executable) ||
      createHash('sha256').update(fs.readFileSync(downloaded)).digest('hex') !== metadata.sha256
    )
      throw new Error('Файл обновления изменился. Загрузите его заново.');
    const helper = path.join(directory, 'install-update.ps1');
    fs.writeFileSync(helper, fs.readFileSync(path.join(__dirname, 'install-update.ps1')));
    const child = launch(
      path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        helper,
        '-Config',
        path.join(directory, 'pending.json'),
      ],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
  }
  schedule();
  return {
    state: () => state,
    check,
    apply,
    setEnabled,
    stop: () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      controller?.abort();
    },
  };
}
module.exports = { createPortableUpdater, newer, releaseAsset };
