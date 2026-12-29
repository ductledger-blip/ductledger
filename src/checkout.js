import { createAppClient } from "./supabase";

const client = createAppClient();
const pending = new URLSearchParams(
  sessionStorage.getItem("dl-checkout") || "",
);
sessionStorage.removeItem("dl-checkout");
const cards = [...document.querySelectorAll(".cards article")];
const status = document.querySelector("#checkout-status");
const market = document.querySelector("#market");
const intervals = document.querySelectorAll(".billing button");
const rates = document.querySelector("#rates");
let interval = pending.get("period") === "annual" ? "annual" : "monthly";
if (
  [...market.options].some((option) => option.value === pending.get("currency"))
) {
  market.value = pending.get("currency");
}
const selected = cards.find(
  (card) => card.dataset[interval] === pending.get("price"),
);

function updatePrices() {
  const currency = market.value;
  const annual = interval === "annual";
  const symbol = { USD: "$", GBP: "£", EUR: "€", AUD: "A$" }[currency];
  rates.cells[0].textContent =
    (annual ? "Annual" : "Monthly") + " (" + currency + ")";
  intervals.forEach((button) =>
    button.setAttribute("aria-pressed", button.id === interval),
  );
  cards.forEach((card, index) => {
    const amount =
      Number(card.dataset[currency.toLowerCase()]) * (annual ? 10 : 1);
    const price = symbol + amount.toLocaleString("en-US");
    card.querySelector("strong").textContent = price;
    card.querySelector(".price span").textContent =
      currency + (annual ? " / year" : " / month");
    rates.cells[index + 1].textContent = price;
  });
}

market.addEventListener("change", updatePrices);
intervals.forEach((button) =>
  button.addEventListener("click", () => {
    interval = button.id;
    updatePrices();
  }),
);
updatePrices();

// Project circular sections of a straight duct, elbow and reducer onto the card.
function drawDuct(canvas, index) {
  const context = canvas.getContext("2d");
  context.strokeStyle = "#48ed52";
  context.lineWidth = 1.5;
  function project(t, angle) {
    const turn = index === 1 ? (t * Math.PI) / 2 : 0;
    const x = index === 1 ? 87 * Math.sin(turn) - 44 : (t - 0.5) * 118;
    const y = index === 1 ? 87 * (1 - Math.cos(turn)) - 44 : 0;
    const radius = index === 2 ? 58 - 30 * t : 43;
    const offset = radius * Math.cos(angle);
    const u = x - offset * Math.sin(turn);
    const v = y + offset * Math.cos(turn);
    return [
      120 + 0.86 * (u - v),
      88 + 0.46 * (u + v) + radius * 0.86 * Math.sin(angle),
    ];
  }
  function stroke(points) {
    context.beginPath();
    for (const point of points) context.lineTo(...point);
    context.stroke();
  }
  const turn = 2 * Math.PI;
  for (let i = 0; i <= 6; i++) {
    context.globalAlpha = i === 0 || i === 6 ? 1 : 0.42;
    stroke(
      Array.from({ length: 65 }, (_, j) => project(i / 6, (j * turn) / 64)),
    );
  }
  context.globalAlpha = 0.7;
  for (let j = 0; j < 12; j++) {
    stroke(
      Array.from({ length: 25 }, (_, i) => project(i / 24, (j * turn) / 12)),
    );
  }
}
cards.forEach((card, index) => drawDuct(card.querySelector("canvas"), index));

const token =
  import.meta.env.VITE_PADDLE_CLIENT_TOKEN ||
  "live_aa7dbb01b9791cc3c02e6c9ca84";

if (/^(live|test)_/.test(token)) {
  const script = document.createElement("script");
  script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
  script.onerror = () => {
    status.textContent =
      "Checkout could not load. Refresh this page to try again.";
  };
  script.onload = () => {
    try {
      if (token.startsWith("test_")) window.Paddle.Environment.set("sandbox");
      window.Paddle.Initialize({
        token,
        eventCallback(event) {
          if (event.name === "checkout.completed") {
            status.textContent =
              "Checkout complete. Check your Paddle email for billing details.";
          }
          if (event.name === "checkout.error") {
            status.textContent =
              "Checkout could not open. Please try again or contact ductledger@gmail.com.";
          }
        },
      });
      cards.forEach((card) => (card.querySelector("button").disabled = false));
      status.textContent = "";
      if (selected) {
        status.textContent =
          "You’re signed in. Review your selection and click the trial button to continue.";
        selected.querySelector("button").focus();
      }
    } catch {
      script.onerror();
    }
  };
  document.head.append(script);
} else {
  status.textContent = "Checkout is unavailable. Contact ductledger@gmail.com.";
}

cards.forEach((card) => {
  card.querySelector("button").addEventListener("click", async () => {
    status.textContent = "Checking your account…";
    const priceId = card.dataset[interval];
    const choice = new URLSearchParams({
      price: priceId,
      currency: market.value,
      period: interval,
    });
    cards.forEach((item) => (item.querySelector("button").disabled = true));
    try {
      const { data, error } = await client.auth.getUser();
      if (!data.user) {
        if (
          error &&
          error.name !== "AuthSessionMissingError" &&
          error.status !== 401
        ) {
          status.textContent =
            "Unable to verify your account. Check your connection and retry.";
          return;
        }
        sessionStorage.setItem("dl-checkout", choice.toString());
        location.assign("/workspace/?next=pricing");
        return;
      }
      if (
        priceId !== card.dataset[interval] ||
        choice.get("currency") !== market.value
      ) {
        status.textContent =
          "Your selection changed. Review the price and try again.";
        return;
      }
      status.textContent = "";
      window.Paddle.Checkout.open({
        items: [{ priceId, quantity: 1 }],
        customData: { supabase_user_id: data.user.id },
      });
    } catch {
      status.textContent =
        "Checkout could not open. Please refresh and try again.";
    } finally {
      cards.forEach((item) => (item.querySelector("button").disabled = false));
    }
  });
});
