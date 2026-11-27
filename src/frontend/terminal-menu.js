/** @module terminal-menu
 * Close the account navigation panel on outside/playfield clicks and Escape.
 */
(() => {
  'use strict';
  const menu=document.querySelector('details.terminal-menu');
  if(!menu)return;
  const summary=menu.querySelector('summary');

  /** Collapse the open menu without affecting unrelated details elements. */ function closeMenu(restoreFocus){
    if(!menu.open)return;
    menu.open=false;
    if(restoreFocus)summary?.focus();
  }

  // Play-field and other outside clicks dismiss the panel; keep clicks inside it.
  document.addEventListener('pointerdown',event=>{
    if(!menu.open||event.target.closest('.terminal-menu'))return;
    closeMenu(false);
  });

  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!menu.open)return;
    // Modal dialogs own Escape first; close the menu only when none are open.
    if(document.querySelector('dialog[open]'))return;
    event.preventDefault();
    closeMenu(true);
  });
})();
