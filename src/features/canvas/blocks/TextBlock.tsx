import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { BackgroundColor, Color, TextStyle } from "@tiptap/extension-text-style";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import {
  Baseline,
  Bold,
  Code,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Radical,
  Rows3,
  Sigma,
  SquareCode,
  Strikethrough,
  Table as TableIcon,
  Trash2,
} from "lucide-react";
import { TableKit } from "@tiptap/extension-table";
import { useCanvas, type Block } from "../store";
import { BlockMenu, type MenuEntry } from "../BlockMenu";
import { focusOnMount, useCanvasApi } from "../canvasContext";
import { InlineMath, MathBlock } from "./inlineMath";
import "katex/dist/katex.min.css";

/** Grid row height and gap, as in Canvas: a block of h rows is 36·h − 12 px tall. */
const ROW = 36;

/** "/" menu items that work inside this text block, shown before the canvas blocks. */
const TEXT_ITEMS: (MenuEntry & { run: (e: Editor) => void })[] = [
  { id: "t-h1", label: "Heading 1", icon: Heading1, hint: "Big section title", keywords: "title h1 #", run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: "t-h2", label: "Heading 2", icon: Heading2, hint: "Section", keywords: "h2 ##", run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: "t-h3", label: "Heading 3", icon: Heading3, hint: "Sub-section", keywords: "h3 ###", run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: "t-ul", label: "Bulleted list", icon: List, hint: "Type - to start one", keywords: "bullet ul", run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: "t-ol", label: "Numbered list", icon: ListOrdered, hint: "Type 1. to start one", keywords: "ordered ol number", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: "t-todo", label: "To-do list", icon: ListChecks, hint: "Type [ ] to start one", keywords: "check task", run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: "t-quote", label: "Quote", icon: Quote, hint: "Type > to start one", keywords: "blockquote", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: "t-code", label: "Code block", icon: SquareCode, hint: "Type ``` to start one", keywords: "code snippet pre", run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: "t-hr", label: "Divider", icon: Minus, hint: "A line across; type --- for one", keywords: "hr line separator rule", run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: "t-table", label: "Table", icon: TableIcon, hint: "Rows and columns inside the text", keywords: "grid rows columns", run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: "t-eq", label: "Equation", icon: Sigma, hint: "Centred equation on its own line", keywords: "math latex formula display block", run: (e) => e.chain().focus().insertMathBlock().run() },
  { id: "inline-eq", label: "Inline equation", icon: Radical, hint: "Math inside this line (Ctrl+Shift+E)", keywords: "math latex formula", run: (e) => e.chain().focus().insertInlineMath().run() },
];

/**
 * Rich text with Markdown shortcuts: "# " heading, "- " list, "[ ] " to-do, "> " quote,
 * "```" code, **bold**, _italic_. "/" opens the block menu (inline equation, or any block
 * below this one). The block grows as the text does.
 */
export function TextBlock({ block }: { block: Block<{ html?: string }> }) {
  const setData = useCanvas((s) => s.setData);
  const api = useCanvasApi();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const openMenu = useRef<() => void>(() => {});
  /** HTML this editor wrote itself; an echo of it (even a late one) is not an outside change. */
  const emitted = useRef(new Set<string>());
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      TextStyle,
      Color,
      BackgroundColor,
      TaskList,
      TaskItem.configure({ nested: true }),
      InlineMath,
      MathBlock,
      TableKit.configure({ table: { resizable: false } }),
      Placeholder.configure({ placeholder: "Write something, or type / for blocks and equations" }),
    ],
    content: block.data.html ?? "",
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      emitted.current.add(html);
      if (emitted.current.size > 64) emitted.current.delete(emitted.current.values().next().value!);
      setData(block.id, { html }, true);
    },
    editorProps: {
      handleKeyDown: (view, e) => {
        // At the start of a line or after a space, like Notion; "and/or" stays text.
        const $f = view.state.selection.$from;
        const before = $f.parent.textBetween(Math.max(0, $f.parentOffset - 1), $f.parentOffset, undefined, "\ufffc");
        if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && (before === "" || /\s/.test(before))) {
          e.preventDefault();
          openMenu.current();
          return true;
        }
        return false;
      },
    },
  });

  // The toolbar follows the cursor: table tools only while it is inside a table.
  const inTable = useEditorState({ editor, selector: (c) => !!c.editor?.isActive("table") });

  openMenu.current = () => {
    if (!editor) return;
    const c = editor.view.coordsAtPos(editor.state.selection.from);
    setMenu({ x: c.left, y: c.bottom + 4 });
  };

  // Keep in sync if the block is replaced from elsewhere (e.g. duplicate/undo later).
  useEffect(() => {
    if (editor && !editor.isFocused && block.data.html !== undefined && !emitted.current.has(block.data.html) && block.data.html !== editor.getHTML()) {
      editor.commands.setContent(block.data.html, { emitUpdate: false });
    }
  }, [block.data.html, editor]);

  // Started by typing on the page: take the keyboard, cursor after what was typed.
  useEffect(() => {
    const pending = editor && focusOnMount.get(block.id);
    if (!editor || !pending) return;
    focusOnMount.delete(block.id);
    pending.editor = editor;
    // Enter typed before the editor existed is kept as "\n": each one starts a new paragraph.
    const ch = editor.chain().focus("end");
    pending.buf.split("\n").forEach((line, i) => {
      if (i > 0) ch.splitBlock();
      if (line) ch.insertContent(line);
    });
    ch.run();
  }, [editor, block.id]);

  // Grow the block when the text no longer fits (never shrinks a size the user chose).
  const body = useRef<HTMLDivElement>(null);
  const layoutRef = useRef(block.layout);
  layoutRef.current = block.layout;
  useEffect(() => {
    const el = body.current?.querySelector<HTMLElement>(".ProseMirror");
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const tools = body.current?.querySelector<HTMLElement>(".text-tools")?.offsetHeight ?? 0;
      // Measure the content itself: the editor stretches to fill the block, so its own
      // height would grow with every step and never settle.
      const last = el.lastElementChild as HTMLElement | null;
      const content = last ? last.getBoundingClientRect().bottom - el.getBoundingClientRect().top : 0;
      const need = Math.ceil((content + tools + 8 + 12 + 12) / ROW);
      const l = layoutRef.current;
      if (need > l.h) useCanvas.getState().setLayouts(block.parentId, [{ i: block.id, ...l, h: need }]);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor, block.id, block.parentId]);

  const entries = useMemo(
    () => [...TEXT_ITEMS, ...(api?.entries ?? []).filter((e) => e.type !== "text" && e.type !== "divider").map((e) => ({ ...e, hint: `Block · ${e.hint ?? ""}` }))],
    [api],
  );

  if (!editor) return null;
  const btn = (active: boolean, onClick: () => void, icon: React.ReactNode, title: string) => (
    <button
      className={`icon-btn tiny ${active ? "on" : ""}`}
      title={title}
      onMouseDown={(e) => {
        e.preventDefault();
        onClick();
      }}
    >
      {icon}
    </button>
  );

  return (
    <div className="text-block" ref={body}>
      <div className="text-tools">
        {btn(editor.isActive("heading", { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 size={13} />, "Heading")}
        {btn(editor.isActive("bold"), () => editor.chain().focus().toggleBold().run(), <Bold size={13} />, "Bold")}
        {btn(editor.isActive("italic"), () => editor.chain().focus().toggleItalic().run(), <Italic size={13} />, "Italic")}
        {btn(editor.isActive("strike"), () => editor.chain().focus().toggleStrike().run(), <Strikethrough size={13} />, "Strikethrough")}
        {btn(editor.isActive("code"), () => editor.chain().focus().toggleCode().run(), <Code size={13} />, "Inline code")}
        <ColorMenu editor={editor} />
        {btn(false, () => editor.chain().focus().insertInlineMath().run(), <Radical size={13} />, "Inline equation (Ctrl+Shift+E)")}
        {btn(editor.isActive("bulletList"), () => editor.chain().focus().toggleBulletList().run(), <List size={13} />, "Bullet list")}
        {btn(editor.isActive("taskList"), () => editor.chain().focus().toggleTaskList().run(), <ListChecks size={13} />, "To-do list")}
        {btn(editor.isActive("blockquote"), () => editor.chain().focus().toggleBlockquote().run(), <Quote size={13} />, "Quote")}
        {btn(false, () => editor.chain().focus().setHorizontalRule().run(), <Minus size={13} />, "Divider")}
        {btn(false, () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), <TableIcon size={13} />, "Table")}
        {inTable && (
          <>
            <span className="text-tools-sep" />
            {btn(false, () => editor.chain().focus().addRowAfter().run(), <Rows3 size={13} />, "Add a row below")}
            {btn(false, () => editor.chain().focus().addColumnAfter().run(), <Columns3 size={13} />, "Add a column to the right")}
            {btn(false, () => editor.chain().focus().deleteRow().run(), <Rows3 size={13} className="del" />, "Delete this row")}
            {btn(false, () => editor.chain().focus().deleteColumn().run(), <Columns3 size={13} className="del" />, "Delete this column")}
            {btn(false, () => editor.chain().focus().deleteTable().run(), <Trash2 size={13} />, "Delete the table")}
          </>
        )}
      </div>
      <EditorContent editor={editor} className="prose" />
      {menu && (
        <BlockMenu
          x={menu.x}
          y={menu.y}
          entries={entries}
          onClose={() => {
            setMenu(null);
            editor.commands.focus();
          }}
          onPick={(e) => {
            setMenu(null);
            const text = TEXT_ITEMS.find((t) => t.id === e.id);
            if (text) text.run(editor);
            else if (e.type && api) api.place(e.type, block, editor.isEmpty, e.data);
          }}
        />
      )}
    </div>
  );
}

/**
 * Text and background colours. Stored as theme variables (`var(--tc-red)`), so a colour
 * stays readable when the theme switches between dark and light.
 */
const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
const cap = (c: string) => c[0].toUpperCase() + c.slice(1);

function ColorMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const color = useEditorState({ editor, selector: (c) => (c.editor.getAttributes("textStyle").color as string | undefined) ?? "" });
  const keep = (e: React.MouseEvent) => e.preventDefault();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest(".text-colors, .text-colors-menu") && setOpen(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const apply = (fn: () => void) => {
    fn();
    setOpen(null);
  };
  return (
    <span className="text-colors">
      <button
        className={`icon-btn tiny ${open ? "on" : ""}`}
        title="Text colour"
        onMouseDown={(e) => {
          keep(e);
          const r = e.currentTarget.getBoundingClientRect();
          setOpen((o) => (o ? null : { x: r.left, y: r.bottom + 4 }));
        }}
      >
        <Baseline size={13} style={color ? { color } : undefined} />
      </button>
      {open &&
        // On the body: the block clips its overflow, and the grid's transforms would move a fixed menu.
        createPortal(
          <div className="text-colors-menu" style={{ left: Math.min(open.x, window.innerWidth - 290), top: open.y }} onMouseDown={keep}>
            <div className="menu-label">Text</div>
            <div className="tc-row">
              <button className="tc-swatch" title="Default" onClick={() => apply(() => editor.chain().focus().unsetColor().run())}>
                A
              </button>
              {COLORS.map((c) => (
                <button key={c} className="tc-swatch" title={cap(c)} style={{ color: `var(--tc-${c})` }} onClick={() => apply(() => editor.chain().focus().setColor(`var(--tc-${c})`).run())}>
                  A
                </button>
              ))}
            </div>
            <div className="menu-label">Background</div>
            <div className="tc-row">
              <button className="tc-swatch" title="None" onClick={() => apply(() => editor.chain().focus().unsetBackgroundColor().run())}>
                A
              </button>
              {COLORS.map((c) => (
                <button
                  key={c}
                  className="tc-swatch"
                  title={cap(c)}
                  style={{ background: `var(--tb-${c})` }}
                  onClick={() => apply(() => editor.chain().focus().setBackgroundColor(`var(--tb-${c})`).run())}
                >
                  A
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}
