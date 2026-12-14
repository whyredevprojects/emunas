/**
 * The narrow-screen header menu (layouts/Base.astro, a `<details class="menu">`): Escape closes
 * it, from its button or from anything inside it, and puts the focus back on the button. Opening
 * and closing are the native disclosure's, which exposes its expanded state itself; without script
 * the menu still opens and closes with the button.
 */
export function startMenu(doc: Document): void {
  for (const menu of doc.querySelectorAll<HTMLDetailsElement>("details.menu")) {
    menu.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector<HTMLElement>("summary")?.focus();
      e.preventDefault();
    });
  }
}
