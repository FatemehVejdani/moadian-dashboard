document.addEventListener("keydown", e => {
  if (e.key !== "Enter" || e.isComposing) return;
  const inp = e.target;
  if (!(inp instanceof HTMLInputElement) || !inp.closest(".cform")) return;
  e.preventDefault();
  const card = inp.closest(".card");
  if (inp.value.trim() !== "") {
    const save = card.querySelector(".cform .btn.primary");
    if (save) save.click();
  }
  const next = card.nextElementSibling;
  const nextInput = next && next.querySelector(".cform input");
  if (nextInput) {
    nextInput.focus();
    nextInput.select();
    nextInput.scrollIntoView({ block: "center", behavior: "smooth" });
  }
});
