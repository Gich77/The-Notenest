(() => {
  const palettes = {
    rose: {
      paper: "#fbf5f7",
      card: "#fffdfd",
      soft: "#faedf0",
      soft2: "#f3e8ed",
      ink: "#392532",
      muted: "#786572",
      green: "#633b57",
      greenDark: "#472b40",
      coral: "#98566d",
      rose: "#bd7f92",
      yellow: "#c6a37a",
      line: "#ead9df"
    },
    garden: {
      paper: "#f4f6ed",
      card: "#fffdf6",
      soft: "#eaf0e3",
      soft2: "#e1e9d8",
      ink: "#26352b",
      muted: "#607263",
      green: "#536849",
      greenDark: "#354b37",
      coral: "#8b5e45",
      rose: "#b79065",
      yellow: "#d6bd7a",
      line: "#d9e0d0"
    },
    ocean: {
      paper: "#eef5f7",
      card: "#fbfdff",
      soft: "#e5f0f3",
      soft2: "#dce9ed",
      ink: "#20333b",
      muted: "#5d737d",
      green: "#286577",
      greenDark: "#1c4752",
      coral: "#3b8190",
      rose: "#72a8b0",
      yellow: "#e1b45c",
      line: "#d2e0e5"
    },
    sunset: {
      paper: "#fcf1ec",
      card: "#fffaf6",
      soft: "#f8e6de",
      soft2: "#f2dbd0",
      ink: "#422c2a",
      muted: "#78605a",
      green: "#9d5144",
      greenDark: "#71392f",
      coral: "#c36f55",
      rose: "#d58e72",
      yellow: "#e5b164",
      line: "#eed8d0"
    },
    lavender: {
      paper: "#f4f1fa",
      card: "#fdfbff",
      soft: "#eee8f6",
      soft2: "#e6def0",
      ink: "#32273f",
      muted: "#736783",
      green: "#655080",
      greenDark: "#47365d",
      coral: "#886eac",
      rose: "#ab90c4",
      yellow: "#ddc184",
      line: "#e1d8ed"
    }
  };

  const fontThemes = {
    classic: {
      heading: 'Georgia, "Times New Roman", serif',
      body: '"Avenir Next", Avenir, "Segoe UI", sans-serif'
    },
    modern: {
      heading: '"Trebuchet MS", "Segoe UI", sans-serif',
      body: 'Arial, Helvetica, sans-serif'
    },
    elegant: {
      heading: '"Palatino Linotype", "Book Antiqua", Palatino, serif',
      body: '"Segoe UI", Arial, sans-serif'
    },
    rounded: {
      heading: '"Trebuchet MS", "Segoe UI", sans-serif',
      body: '"Arial Rounded MT Bold", "Trebuchet MS", sans-serif'
    }
  };

  function isHexColor(value) {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  }

  function luminance(value) {
    const channels = value.slice(1).match(/.{2}/g).map((channel) => parseInt(channel, 16) / 255);
    const linear = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    );
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }

  function contrastRatio(first, second) {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }

  function readableCustomColors(colors) {
    const values = [colors.background, colors.surface, colors.text, colors.accent];
    if (!values.every(isHexColor)) return false;
    return contrastRatio(colors.text, colors.background) >= 4.5
      && contrastRatio(colors.text, colors.surface) >= 4.5
      && contrastRatio(colors.accent, colors.background) >= 4.5
      && contrastRatio(colors.accent, colors.surface) >= 4.5;
  }

  function foregroundFor(background) {
    return contrastRatio(background, "#000000") >= contrastRatio(background, "#ffffff")
      ? "#000000"
      : "#ffffff";
  }

  function getPalette(name) {
    const palette = palettes[name];
    return palette ? { ...palette } : { ...palettes.rose };
  }

  function apply(event) {
    const palette = getPalette(event && event.theme_preset);
    const fonts = fontThemes[event && event.font_theme] || fontThemes.classic;
    const colors = { ...palette };
    let warning = "";

    if (event && event.custom_colors_enabled === true) {
      const custom = {
        background: event.custom_background_color,
        surface: event.custom_surface_color,
        text: event.custom_text_color,
        accent: event.custom_accent_color
      };
      if (readableCustomColors(custom)) {
        colors.paper = custom.background;
        colors.card = custom.surface;
        colors.soft = custom.surface;
        colors.soft2 = custom.surface;
        colors.ink = custom.text;
        colors.muted = custom.text;
        colors.greenDark = custom.text;
        colors.green = custom.accent;
        colors.coral = custom.accent;
        colors.rose = custom.accent;
      } else {
        warning = "Custom colours did not meet the contrast requirements; the selected palette is being used.";
      }
    }

    const root = document.documentElement;
    const variables = {
      "--paper": colors.paper,
      "--card": colors.card,
      "--soft": colors.soft,
      "--soft-2": colors.soft2,
      "--ink": colors.ink,
      "--muted": colors.muted,
      "--green": colors.green,
      "--green-dark": colors.greenDark,
      "--coral": colors.coral,
      "--rose": colors.rose,
      "--yellow": colors.yellow,
      "--line": colors.line,
      "--hero-ink": foregroundFor(colors.green),
      "--hero-copy": foregroundFor(colors.green),
      "--hero-highlight": foregroundFor(colors.yellow),
      "--cta-ink": foregroundFor(colors.yellow),
      "--serif": fonts.heading,
      "--sans": fonts.body
    };
    Object.entries(variables).forEach(([name, value]) => root.style.setProperty(name, value));
    return { warning };
  }

  window.NoteNestTheme = {
    getPalette,
    readableCustomColors,
    apply
  };
})();
