import { expect, type Page } from "@playwright/test";
import sharp from "sharp";

export async function boardImages(panel: Page) {
  const png = await sharp({
    create: { width: 960, height: 360, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  const file = { name: "demo.png", mimeType: "image/png", buffer: png };
  let remote = 0;
  await panel.route("https://images.example.org/**", (route) => {
    remote++;
    return route.abort();
  });
  await panel
    .getByRole("button", { name: "Nueva tarjeta", exact: true })
    .click();
  const dialog = panel.locator("dialog.card-dialog");
  const title = "Capturas de prueba";
  const open = () =>
    panel.getByRole("button", { name: new RegExp(title) }).click();
  await dialog.getByLabel("Título", { exact: true }).fill(title);
  await dialog
    .getByRole("combobox", { name: "Columna", exact: true })
    .selectOption({ label: "Refinar con IA" });
  const field = (label: string) =>
    dialog.locator(".markdown-field").filter({ hasText: label });
  const description = field("Descripción");
  const plan = field("Plan de implementación");
  const editor = description.locator("textarea");
  const picker = description.locator("input[type=file]");
  const cancel = description.getByRole("button", { name: "Cancelar imagen" });
  const preview = description.getByRole("button", { name: "Vista previa" });
  const submit = dialog.getByRole("button", { name: "Crear tarjeta" });
  const alt = dialog.getByLabel("Texto alternativo");
  const upload = dialog.getByRole("button", { name: "Subir imagen" });
  await editor.fill("x".repeat(3000));
  await picker.setInputFiles(file);
  await expect(dialog.getByRole("alert")).toContainText("límite de texto");
  await expect(submit).toBeDisabled();
  await cancel.click();
  const draft =
    "Antes Después\n![Externa](https://images.example.org/demo.png)";
  await editor.fill(draft);
  await picker.setInputFiles({
    ...file,
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
  });
  await expect(dialog.getByRole("alert")).toContainText("5 MiB");
  await cancel.click();
  await picker.setInputFiles({ ...file, buffer: Buffer.from("demo") });
  await alt.fill("Inválida");
  await upload.click();
  await expect(dialog.getByRole("alert")).toContainText("válida");
  await cancel.click();
  await expect(editor).toHaveValue(draft);
  await editor.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(6, 6));
  const chosen = panel.waitForEvent("filechooser");
  await description.getByRole("button", { name: "Insertar imagen" }).click();
  await (await chosen).setFiles(file);
  await alt.fill("Panel principal");
  await panel.route("**/board/images/description?*", (route) => route.abort(), {
    times: 1,
  });
  await upload.click();
  await expect(editor).toHaveValue(draft);
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  await expect(editor).toHaveValue(
    /^Antes !\[Panel principal\]\(\/evolv-image\/[a-f0-9-]+\)Después/,
  );
  const stored = await editor.inputValue();
  await preview.click();
  const image = description.getByRole("img", { name: "Panel principal" });
  await expect(image).toHaveJSProperty("naturalWidth", 960);
  await expect(description.locator(".markdown-preview")).toContainText(
    "Externa",
  );
  await plan.locator("textarea").evaluate((e, bytes) => {
    const data = new DataTransfer();
    data.items.add(
      new File([new Uint8Array(bytes)], "plan.png", { type: "image/png" }),
    );
    e.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, Array.from(png));
  await alt.fill("Boceto");
  await upload.click();
  await expect(submit).toBeEnabled();
  await plan.getByRole("button", { name: "Vista previa" }).click();
  const mockup = plan.getByRole("img", { name: "Boceto" });
  await expect(mockup).toHaveJSProperty("naturalWidth", 960);
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await panel.reload();
  await open();
  await expect(editor).toHaveValue(stored);
  await expect(mockup).toHaveJSProperty("naturalWidth", 960);
  await panel.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole("button", { name: "Pantalla completa" }).click();
  await preview.click();
  await expect(image).toHaveJSProperty("naturalWidth", 960);
  expect((await image.boundingBox())!.width).toBeLessThan(390);
  await description
    .getByRole("button", { name: /Ampliar imagen/ })
    .press("Enter");
  const viewer = panel.getByRole("dialog", { name: "Panel principal" });
  await expect(viewer).toBeVisible();
  await panel.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await plan.getByRole("button", { name: "Editar", exact: true }).click();
  await plan.locator("textarea").fill("Revisar avance");
  await dialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(dialog).toHaveCount(0);
  await panel.setViewportSize({ width: 1440, height: 900 });
  await panel.route(
    "**/v1/admin/projects?*",
    async (route) => {
      const response = await route.fetch();
      if (!response.ok()) {
        await route.fulfill({ response });
        return;
      }
      const projects = await response.json();
      await route.fulfill({
        response,
        json: projects.map((p: object) => ({ ...p, canModerate: false })),
      });
    },
    { times: 1 },
  );
  await panel.reload();
  await open();
  await expect(image).toHaveJSProperty("naturalWidth", 960);
  await expect(
    dialog.getByRole("button", { name: "Insertar imagen" }),
  ).toHaveCount(0);
  await expect(mockup).toHaveCount(0);
  await expect(plan).toContainText("Revisar avance");
  await dialog.getByRole("button", { name: "Cerrar detalle" }).click();
  expect(remote).toBe(0);
  await panel.reload();
}
