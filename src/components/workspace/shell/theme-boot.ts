// Shared by the server layout and the client preferences hook.
export const THEME_KEY = 'snow-theme';

// Runs before first paint (inlined in layout.tsx) so the saved theme never flashes.
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;
