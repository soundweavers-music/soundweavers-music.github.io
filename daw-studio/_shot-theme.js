// 課程截圖一律用「世界聲音・木質淺色」。
try { localStorage.setItem('zhiyin-daw-theme', 'wood-light'); } catch (e) {}
document.documentElement.setAttribute('data-theme', 'wood-light');
// 英文版課程：介面先切成英文（DAW 的 i18n 讀這個鍵），不然截圖會是中文。
try { localStorage.setItem('zhiyin-daw-lang', 'en'); } catch (e) {}
