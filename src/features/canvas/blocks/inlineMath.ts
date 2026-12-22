import { InputRule, Node } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import katex from "katex";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    inlineMath: {
      /** Insert an empty inline equation at the cursor and open its editor. */
      insertInlineMath: () => ReturnType;
    };
    mathBlock: {
      /** Insert an empty display equation (its own centred line) and open its editor. */
      insertMathBlock: () => ReturnType;
    };
  }
}

/** The equation being edited, so a new node can open its editor as soon as it's drawn. */
let openNext = false;

/**
 * Small editor under an inline equation: LaTeX on top, live preview below. Enter or a
 * click elsewhere keeps it, Esc cancels; an empty equation is removed.
 */
function openEditor(editor: Editor, anchor: HTMLElement, getPos: () => number | undefined, latex: string, display = false) {
  document.querySelector(".im-editor")?.remove();
  const box = document.createElement("div");
  box.className = "popover im-editor";
  const input = document.createElement("input");
  input.className = "im-input mono";
  input.placeholder = "LaTeX, e.g. 2\\pi r";
  input.value = latex;
  const preview = document.createElement("div");
  preview.className = "im-preview";
  const hint = document.createElement("div");
  hint.className = "im-hint mono";
  hint.textContent = "Enter to keep · Esc to cancel";
  box.append(input, preview, hint);
  document.body.appendChild(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 320))}px`;
  box.style.top = `${r.bottom + 6}px`;
  const draw = () => katex.render(input.value || "\\text{…}", preview, { throwOnError: false, displayMode: display });
  draw();

  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    box.remove();
    window.removeEventListener("pointerdown", outside, true);
    const pos = getPos();
    if (pos === undefined) return;
    const value = keep ? input.value.trim() : latex;
    if (!value) {
      editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run();
    } else {
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeMarkup(pos, undefined, { latex: value });
          return true;
        })
        .setTextSelection(pos + 1)
        .run();
    }
  };
  const outside = (e: PointerEvent) => {
    if (!box.contains(e.target as globalThis.Node)) finish(true);
  };
  window.addEventListener("pointerdown", outside, true);
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  setTimeout(() => input.focus(), 0);
}

/**
 * Inline equations in text blocks, like Notion: "/" → Inline equation, Ctrl+Shift+E, or
 * type `$$x^2$$`. Click one to edit it in a small box with a preview. Stored as
 * <span data-latex="…">, so the HTML keeps the source.
 */
export const InlineMath = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { latex: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "span[data-latex]", getAttrs: (el) => ({ latex: (el as HTMLElement).getAttribute("data-latex") ?? "" }) }];
  },

  renderHTML({ node }) {
    return ["span", { "data-latex": node.attrs.latex, class: "inline-math" }, `$${node.attrs.latex}$`];
  },

  renderText({ node }) {
    return `$${node.attrs.latex}$`;
  },

  addCommands() {
    return {
      insertInlineMath:
        () =>
        ({ commands }) => {
          openNext = true;
          return commands.insertContent({ type: this.name, attrs: { latex: "" } });
        },
    };
  },

  addKeyboardShortcuts() {
    return { "Mod-Shift-e": () => this.editor.commands.insertInlineMath() };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("span");
      dom.className = "inline-math";
      dom.contentEditable = "false";
      const draw = (latex: string) => {
        dom.dataset.latex = latex;
        dom.title = "Click to edit the equation";
        dom.classList.toggle("empty", !latex);
        katex.render(latex || "\\square", dom, { throwOnError: false, displayMode: false });
      };
      draw(node.attrs.latex);
      const pos = () => (typeof getPos === "function" ? getPos() : undefined);
      dom.addEventListener("mousedown", (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        openEditor(editor, dom, pos, dom.dataset.latex ?? "");
      });
      if (openNext) {
        openNext = false;
        requestAnimationFrame(() => openEditor(editor, dom, pos, ""));
      }
      return {
        dom,
        update: (n) => {
          if (n.type.name !== "inlineMath") return false;
          draw(n.attrs.latex);
          return true;
        },
      };
    };
  },

  addInputRules() {
    return [
      new InputRule({
        // $$…$$ like Notion; a single $ stays a dollar sign.
        find: /\$\$([^$\n]+)\$\$$/,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match[1].trim() }));
        },
      }),
    ];
  },
});

/**
 * Display equation inside a text block: its own centred line, like Notion's block
 * equation, so one text block can hold a whole derivation. Stored as
 * <div data-math-block data-latex="…">.
 */
export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return { latex: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "div[data-math-block]", getAttrs: (el) => ({ latex: (el as HTMLElement).getAttribute("data-latex") ?? "" }) }];
  },

  renderHTML({ node }) {
    return ["div", { "data-math-block": "", "data-latex": node.attrs.latex, class: "math-block" }, `$$${node.attrs.latex}$$`];
  },

  renderText({ node }) {
    return `$$${node.attrs.latex}$$`;
  },

  addCommands() {
    return {
      insertMathBlock:
        () =>
        ({ commands }) => {
          openNext = true;
          return commands.insertContent({ type: this.name, attrs: { latex: "" } });
        },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.className = "math-block";
      dom.contentEditable = "false";
      const draw = (latex: string) => {
        dom.dataset.latex = latex;
        dom.title = "Click to edit the equation";
        dom.classList.toggle("empty", !latex);
        katex.render(latex || "\\text{Click to write an equation}", dom, { throwOnError: false, displayMode: true });
      };
      draw(node.attrs.latex);
      const pos = () => (typeof getPos === "function" ? getPos() : undefined);
      dom.addEventListener("mousedown", (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        openEditor(editor, dom, pos, dom.dataset.latex ?? "", true);
      });
      if (openNext) {
        openNext = false;
        requestAnimationFrame(() => openEditor(editor, dom, pos, "", true));
      }
      return {
        dom,
        update: (n) => {
          if (n.type.name !== "mathBlock") return false;
          draw(n.attrs.latex);
          return true;
        },
      };
    };
  },
});
