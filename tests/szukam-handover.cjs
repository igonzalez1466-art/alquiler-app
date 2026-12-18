const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, imports = {}) {
  const exports = {};
  const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(outputText, { exports, require: name => {
    assert.ok(Object.hasOwn(imports, name), "Unexpected import: " + name);
    return imports[name];
  } });
  return exports;
}

const jsx = (type, props) => ({ type, props });
const nodeImports = {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  react: { useRef: current => ({ current }), useState: value => [value] },
  "next/navigation": { useRouter: () => ({}) },
  "@/app/lib/userMessage": {},
  "@/app/lib/bookingActionFeedback": {},
};
const componentPath = "app/bookings/[id]/_components/";
const actionPath = "app/bookings/[id]/_actions/";
const shippingMethod = load("app/lib/shippingMethod.ts");
const deliveryPolicy = load("app/lib/deliveryPolicy.ts");

function nodes(value) {
  if (Array.isArray(value)) return value.flatMap(nodes);
  return value?.props ? [value, ...nodes(value.props.children)] : [];
}

for (const stage of [
  { form: "ShippingForm", action: "updateShippingAction", status: "shippingStatus", tracking: "trackingNumber", error: /zgodny z rezerwacją/ },
  { form: "ReturnForm", action: "updateReturnAction", status: "returnStatus", tracking: "returnTrackingNumber", error: /zgodny z rezerwacją/ },
]) {
  test(stage.form + " displays only personal handover for a Szukam booking", () => {
    const Fields = load(componentPath + "ShippingMethodFields.tsx", {
      ...nodeImports, "@/app/lib/inpostTracking": { isInpost: value => value === "InPost" },
    }).default;
    const Form = load(componentPath + stage.form + ".tsx", {
      ...nodeImports, "./ShippingMethodFields": { default: Fields }, ["../_actions/" + stage.action]: {},
    }).default;
    const props = { bookingId: "booking", locked: false, initial: { [stage.status]: "PENDING" } };
    const lockedFields = nodes(Form({ ...props, personalOnly: true })).find(node => node.type === Fields);
    const locked = nodes(Fields(lockedFields.props));
    const method = locked.find(node => node.props.name === "deliveryMethod");
    assert.equal(method.type, "input");
    assert.equal(method.props.value, "PERSONAL");
    assert.equal(locked.some(node => node.type === "select"), false);
    const regularFields = nodes(Form(props)).find(node => node.type === Fields);
    assert.ok(nodes(Fields(regularFields.props)).some(node => node.type === "option" && node.props.value === "INPOST"));
  });

  test(stage.action + " rejects an InPost submission for Szukam", async () => {
    const booking = { id: "booking", szukamOfferId: "offer" };
    const handler = load(actionPath + stage.action + ".ts", {
      "@/app/lib/defaultDeliveryPoint": {},
      "@/app/lib/cancelledIncidentReturn": {},
      "@/app/lib/prisma": { prisma: {
        booking: { findUnique: async ({ select }) => {
          assert.equal(select.szukamOfferId, true);
          return booking;
        } },
        $transaction: () => assert.fail("Unexpected write"),
      } },
      "@prisma/client": {},
      "next-auth/next": { getServerSession: async () => ({ user: { id: "participant" } }) },
      "@/auth.config": {},
      "next/cache": {},
      "@/app/lib/mailer": { sendMail: () => assert.fail("Unexpected email") },
      "@/app/lib/incidentPolicy": {},
      "@/app/lib/renterCancellationPolicy": {},
      "@/app/lib/shippingMethod": shippingMethod,
      "@/app/lib/deliveryPolicy": deliveryPolicy,
      "@/app/lib/inpostTracking": {},
    })[stage.action];
    const form = new FormData();
    form.set("bookingId", booking.id);
    form.set("deliveryMethod", "INPOST");
    form.set(stage.status, "SHIPPED");
    form.set(stage.tracking, "123456789012345678901234");
    await assert.rejects(handler(form), stage.error);
  });
}
