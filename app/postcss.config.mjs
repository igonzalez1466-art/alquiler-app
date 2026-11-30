// postcss.config.mjs
import tailwindcss from "tailwindcss";
import tailwindcssNesting from "@tailwindcss/nesting";
import autoprefixer from "autoprefixer";

const config = {
  plugins: [
    tailwindcssNesting,
    tailwindcss,
    autoprefixer,
  ],
};

export default config;
