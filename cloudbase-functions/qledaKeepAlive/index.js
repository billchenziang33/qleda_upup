const DEFAULT_TARGET_URL = "https://qleda-api-263206-10-1437709388.sh.run.tcloudbase.com/health";
const TORONTO_TIME_ZONE = "America/Toronto";

function getTorontoSchedule(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TORONTO_TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const firstHour = ["Wed", "Thu", "Fri"].includes(weekday) ? 10 : 8;

  return { hour, firstHour };
}

function isTorontoDaytime(now = new Date()) {
  const { hour, firstHour } = getTorontoSchedule(now);
  return hour >= firstHour && hour < 22;
}

function shouldPingToronto(now = new Date()) {
  const { hour, firstHour } = getTorontoSchedule(now);
  return hour >= firstHour && hour < 22 && (hour - firstHour) % 2 === 0;
}

exports.isTorontoDaytime = isTorontoDaytime;
exports.shouldPingToronto = shouldPingToronto;

exports.main = async (event = {}) => {
  const targetUrl = event.targetUrl || process.env.KEEPALIVE_TARGET_URL || DEFAULT_TARGET_URL;
  const startedAt = Date.now();

  const now = new Date();
  if (!isTorontoDaytime(now)) {
    return {
      ok: true,
      skipped: true,
      reason: "outside_toronto_daytime_window",
      durationMs: Date.now() - startedAt
    };
  }
  if (!shouldPingToronto(now)) {
    return {
      ok: true,
      skipped: true,
      reason: "off_two_hour_toronto_schedule",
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
