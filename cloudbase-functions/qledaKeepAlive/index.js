const DEFAULT_TARGET_URL = "https://qleda-api-263206-10-1437709388.sh.run.tcloudbase.com/health";
const TORONTO_TIME_ZONE = "America/Toronto";

function isTorontoDaytime() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TORONTO_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(new Date());
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);

  return hour >= 8 && (hour < 22 || (hour === 22 && minute === 0));
}

exports.main = async (event = {}) => {
  const targetUrl = event.targetUrl || process.env.KEEPALIVE_TARGET_URL || DEFAULT_TARGET_URL;
  const startedAt = Date.now();

  if (!isTorontoDaytime()) {
    return {
      ok: true,
      skipped: true,
      reason: "outside_toronto_daytime_window",
      durationMs: Date.now() - startedAt
    };
  }

  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "user-agent": "qleda-cloudbase-keepalive/1.0"
      },
      signal: AbortSignal.timeout(15000)
    });

    const body = await response.text();

    console.log(
      JSON.stringify({
        targetUrl,
        ok: response.ok,
        status: response.status,
        durationMs: Date.now() - startedAt
      })
    );

    return {
      ok: response.ok,
      status: response.status,
      durationMs: Date.now() - startedAt,
      body: body.slice(0, 500)
    };
  } catch (error) {
    console.error(
      JSON.stringify({
        targetUrl,
        ok: false,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error)
      })
    );

    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error)
    };
  }
};
