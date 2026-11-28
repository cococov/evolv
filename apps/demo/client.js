const project = document.documentElement.dataset.project;
const { mountEvolv } = await import(
  document.documentElement.dataset.api +
    "/v1/projects/" +
    encodeURIComponent(project) +
    "/embed/v1/portal.js"
);
const form = document.querySelector("form"),
  logout = document.querySelector("#logout"),
  status = document.querySelector("[role=status]");
document.querySelector("h1").textContent =
  project === "alpha" ? "Demo Alpha" : "Demo Beta";
document.querySelector("label").textContent =
  project === "alpha"
    ? "Contraseña de la cuenta demo"
    : "Código de acceso de un solo uso";
const post = (path, body) =>
  fetch(path, {
    method: "POST",
    ...(body
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
let widget;
function signedOut() {
  widget?.unmount();
  widget = null;
  form.hidden = false;
  logout.hidden = true;
}
function signedIn() {
  form.hidden = true;
  logout.hidden = false;
  status.textContent = "";
  widget = mountEvolv(document.querySelector("main"), {
    sessionEndpoint: "/session",
    onAuthRequired: signedOut,
    locale: "es",
  });
}
form.onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await post("/login", {
      proof: document.querySelector("#proof").value,
    });
    form.reset();
    if (!r.ok) throw Error();
    signedIn();
  } catch {
    status.textContent = "No se pudo iniciar sesión.";
  }
};
logout.onclick = async () => {
  try {
    const r = await post("/logout");
    if (!r.ok) throw Error();
    signedOut();
  } catch {
    status.textContent = "Error al cerrar sesión.";
  }
};
if ((await post("/session")).ok) signedIn();
