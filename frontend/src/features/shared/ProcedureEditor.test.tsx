import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProcedureEditor } from "./ProcedureEditor";
import { ProcedureView } from "./ProcedureView";

const exec = vi.fn((_cmd: string, _ui?: boolean, _value?: string) => true);
const state = vi.fn((_cmd: string) => false);

beforeEach(() => {
  exec.mockClear();
  state.mockReset();
  state.mockReturnValue(false);
  Object.assign(document, {
    execCommand: exec,
    queryCommandState: state,
    queryCommandValue: () => "p",
  });
});
afterEach(() => {
  // @ts-expect-error pulizia dei comandi simulati
  delete document.execCommand;
});

const area = () => screen.getByRole("textbox", { name: "Procedimento" });

describe("ProcedureEditor", () => {
  it("mostra il contenuto ripulito e il testo guida quando è vuoto", () => {
    const { rerender } = render(<ProcedureEditor value="" onChange={() => undefined} />);
    expect(area()).toHaveAttribute("data-empty");
    rerender(
      <ProcedureEditor
        value={'<p onclick="x()">Ciao <b>mondo</b></p>'}
        onChange={() => undefined}
      />,
    );
    expect(area().innerHTML).toBe("<p>Ciao <strong>mondo</strong></p>");
    expect(area()).not.toHaveAttribute("data-empty");
  });

  it("i pulsanti applicano il formato e non rubano il fuoco", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ProcedureEditor value="<p>Testo</p>" onChange={onChange} />);
    const toolbar = screen.getByRole("toolbar", { name: "Formato del testo" });
    expect(toolbar.querySelectorAll("button")).toHaveLength(8);
    await user.click(screen.getByRole("button", { name: "Grassetto" }));
    expect(exec).toHaveBeenCalledWith("bold", false, undefined);
    await user.click(screen.getByRole("button", { name: "Elenco puntato" }));
    expect(exec).toHaveBeenCalledWith("insertUnorderedList", false, undefined);
    await user.click(screen.getByRole("button", { name: "Elenco numerato" }));
    expect(exec).toHaveBeenCalledWith("insertOrderedList", false, undefined);
    await user.click(screen.getByRole("button", { name: "Sottotitolo" }));
    expect(exec).toHaveBeenCalledWith("formatBlock", false, "h3");
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    expect(exec).toHaveBeenCalledWith("undo", false, undefined);
    await user.click(screen.getByRole("button", { name: "Ripeti" }));
    expect(exec).toHaveBeenCalledWith("redo", false, undefined);
  });

  it("scorciatoie Ctrl/Cmd + B, I, U", () => {
    render(<ProcedureEditor value="" onChange={() => undefined} />);
    fireEvent.keyDown(area(), { key: "b", ctrlKey: true });
    fireEvent.keyDown(area(), { key: "i", metaKey: true });
    fireEvent.keyDown(area(), { key: "u", ctrlKey: true });
    fireEvent.keyDown(area(), { key: "b" }); // senza Ctrl: niente
    expect(
      exec.mock.calls.map((c) => c[0]).filter((c) => c !== "defaultParagraphSeparator"),
    ).toEqual(["bold", "italic", "underline"]);
  });

  it("aria-pressed segue il formato nella posizione del cursore", () => {
    state.mockImplementation((cmd: string) => cmd === "bold");
    render(<ProcedureEditor value="<p>Ciao</p>" onChange={() => undefined} />);
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(area());
    sel.removeAllRanges();
    sel.addRange(range);
    fireEvent(document, new Event("selectionchange"));
    expect(screen.getByRole("button", { name: "Grassetto" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Corsivo" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("emette sempre HTML ripulito dopo la digitazione", () => {
    const onChange = vi.fn();
    render(<ProcedureEditor value="" onChange={onChange} />);
    area().innerHTML = '<div style="x">Ciao <b>a</b><script>1</script></div>';
    fireEvent.input(area());
    expect(onChange).toHaveBeenLastCalledWith("<p>Ciao <strong>a</strong></p>");
  });

  it("incollando HTML ricco si inserisce solo la versione ripulita", () => {
    render(<ProcedureEditor value="" onChange={() => undefined} />);
    const html =
      '<p class="MsoNormal"><span style="font-weight:bold;font-family:Calibri">Burro</span> <img src=x onerror=alert(1)></p><script>x()</script>';
    fireEvent.paste(area(), {
      clipboardData: { getData: (t: string) => (t === "text/html" ? html : "Burro") },
    });
    expect(exec).toHaveBeenCalledWith("insertHTML", false, "<p><strong>Burro</strong></p>");
  });

  it("incollando testo semplice crea paragrafi con escape", () => {
    render(<ProcedureEditor value="" onChange={() => undefined} />);
    fireEvent.paste(area(), {
      clipboardData: { getData: (t: string) => (t === "text/plain" ? "a < b\n\nsecondo" : "") },
    });
    expect(exec).toHaveBeenCalledWith("insertHTML", false, "<p>a &lt; b</p><p>secondo</p>");
  });

  it("disattivato: non modificabile e senza azioni", () => {
    render(<ProcedureEditor value="<p>x</p>" disabled onChange={() => undefined} />);
    expect(area()).toHaveAttribute("contenteditable", "false");
    expect(screen.getByRole("button", { name: "Grassetto" })).toBeDisabled();
  });
});

describe("ProcedureView", () => {
  it("mostra solo i tag ammessi, senza attributi né script", () => {
    const { container } = render(
      <ProcedureView
        html={
          '<h3>Impasto</h3><p style="x" onclick="y()">Mescola <strong>forte</strong><script>alert(1)</script></p><ul><li>uno</li></ul><img src=x>'
        }
      />,
    );
    expect(container.querySelector("script,img")).toBeNull();
    expect(container.querySelector("[style],[onclick]")).toBeNull();
    expect(container.querySelector("h3")?.textContent).toBe("Impasto");
    expect(container.querySelector("strong")?.textContent).toBe("forte");
    expect(container.querySelectorAll("li")).toHaveLength(1);
  });
  it("vuoto: non renderizza nulla", () => {
    const { container } = render(<ProcedureView html="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
