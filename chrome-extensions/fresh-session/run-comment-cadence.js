(async () => {
  const out = document.getElementById("out");
  const log = (s) => {
    out.textContent = typeof s === "string" ? s : JSON.stringify(s, null, 2);
  };

  async function call(type, extra = {}) {
    const res = await chrome.runtime.sendMessage({ type, ...extra });
    log(res);
    return res;
  }

  document.getElementById("seed").onclick = () => call("seedCommentCadence");
  document.getElementById("run").onclick = () =>
    call("runCommentCadenceBatch", { limit: 10 });
  document.getElementById("status").onclick = () => call("getCommentCadenceStatus");
  document.getElementById("enable").onclick = () =>
    call("setCommentCadence", { enabled: true });
  document.getElementById("disable").onclick = () =>
    call("setCommentCadence", { enabled: false });

  const params = new URLSearchParams(location.search || "");
  if (params.get("seed") === "1") {
    await call("seedCommentCadence");
  }
  if (params.get("run") === "1") {
    await call("seedCommentCadence", { onlyIfEmpty: true });
    await call("setCommentCadence", { enabled: true });
    await call("runCommentCadenceBatch", { limit: Number(params.get("limit") || 10) });
  } else {
    await call("getCommentCadenceStatus");
  }
})();
