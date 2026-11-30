/* Fond animé (dégradé grainé WebGL) et thème des pages privées de /routine : automatique selon
 * l'heure (clair de 7 h à 20 h), ou clair, ou sombre, au choix du bouton #themeToggleBtn, retenu dans
 * le navigateur. Appelé par le tableau de bord et la page Sécurité. */
import { createGrainient } from './grainient';

export function startRoutineTheme() {
  // ===== BACKGROUND: dégradé grainé animé.
  // Réglages d'origine du composant (reactbits.dev) : seules les couleurs
  // sont adaptées à la palette du dashboard.
  const BG_BASE = {
    timeSpeed: 0.25,
    colorBalance: 0.0,
    warpStrength: 1.0,
    warpFrequency: 5.0,
    warpSpeed: 2.0,
    warpAmplitude: 50.0,
    blendAngle: 0.0,
    blendSoftness: 0.05,
    rotationAmount: 500.0,
    noiseScale: 2.0,
    // Grain désactivé côté shader : il est rendu en calque CSS fixe
    // au-dessus du canvas (voir `.grainient-bg::after`). Dans le shader il
    // était écrêté par le `clamp` dans les zones claires, ce qui le faisait
    // paraître se déplacer avec le dégradé.
    grainAmount: 0,
    grainScale: 2.0,
    grainAnimated: false,
    contrast: 1.5,
    gamma: 1.0,
    saturation: 1.0,
    centerX: 0.0,
    centerY: 0.0,
    zoom: 0.9,
  };
  // Trois teintes distinctes de la palette, sans blanc : le violet éclairci
  // garde le champ assez clair pour que les cartes blanches ressortent, le
  // cyan sert de base sourde pour éviter la bouillie mauve.
  const BG_LIGHT = {
    color1: '#d3b3e2', // violet éclairci
    color2: '#8b80f9', // indigo
    color3: '#628f93', // cyan
  };
  // De nuit, on descend d'un cran en luminosité sur les mêmes teintes.
  const BG_DARK = {
    color1: '#6f66d6', // indigo assombri
    color2: '#a67fbd', // violet assombri
    color3: '#151d3d', // raisin profond
  };

  const grainient = (() => {
    const el = document.getElementById('grainientBg');
    return el ? createGrainient(el, { ...BG_BASE, ...BG_LIGHT }) : null;
  })();

  function applyBackgroundPalette(theme: 'light' | 'dark') {
    grainient?.update(theme === 'dark' ? BG_DARK : BG_LIGHT);
  }

  // ===== THEME (auto by time-of-day / light / dark) =====
  const THEME_DAY_START = 7;
  const THEME_NIGHT_START = 20;

  function getAutoTheme(): 'light' | 'dark' {
    const h = new Date().getHours();
    return h >= THEME_DAY_START && h < THEME_NIGHT_START ? 'light' : 'dark';
  }
  function getThemeMode(): 'auto' | 'light' | 'dark' {
    return (localStorage.getItem('routine-theme') as 'light' | 'dark' | null) ?? 'auto';
  }
  function getEffectiveTheme(mode: 'auto' | 'light' | 'dark') {
    return mode === 'auto' ? getAutoTheme() : mode;
  }
  function updateThemeButton(mode: 'auto' | 'light' | 'dark') {
    const btn = document.getElementById('themeToggleBtn');
    if (!btn) return;
    const icons = { auto: '&#9681;', light: '&#9728;', dark: '&#9790;' };
    const titles = { auto: "Mode auto (suivant l'heure)", light: 'Mode clair', dark: 'Mode sombre' };
    btn.innerHTML = icons[mode];
    btn.title = titles[mode];
    btn.classList.toggle('theme-auto', mode === 'auto');
  }
  function applyTheme(mode: 'auto' | 'light' | 'dark') {
    const effective = getEffectiveTheme(mode);
    document.documentElement.setAttribute('data-theme', effective);
    updateThemeButton(mode);
    applyBackgroundPalette(effective);
  }

  document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
    const current = getThemeMode();
    const next = { auto: 'light', light: 'dark', dark: 'auto' }[current] as 'auto' | 'light' | 'dark';
    if (next === 'auto') localStorage.removeItem('routine-theme');
    else localStorage.setItem('routine-theme', next);
    applyTheme(next);
  });

  setInterval(() => {
    if (getThemeMode() === 'auto') {
      const desired = getAutoTheme();
      if (desired !== document.documentElement.getAttribute('data-theme')) applyTheme('auto');
    }
  }, 60000);

  applyTheme(getThemeMode());
}
