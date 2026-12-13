#!/usr/bin/env python3
"""Text edits for scripts/harden-litellm.sh. Standard library only.

Every subcommand reads one file, writes the edited text to OUT and prints one
`change: ...` line per edit. It never prints a key value. Exit 3 means the file
is shaped in a way this helper will not guess at; nothing is written then.

  config-key  CONFIG [--print-key]       exit 0 when a literal key exists; print it to stdout only with --print-key
  config-edit CONFIG OUT --env-var N [--budget X --duration D]   without a budget: only moves literal keys out
  budget-read CONFIG [--parked FILE]     JSON: max_budget, budget_duration, served models (paid or local), parked models
  paid-off CONFIG OUT --parked FILE --parked-out OUT2   budget 0: park every paid model and drop max_budget entirely
  paid-on CONFIG OUT --parked FILE       put parked paid models back in model_list (the caller then sets a budget)
  compose-edit COMPOSE OUT --container C --env-var N
  plist-edit PLIST OUT --launcher PATH
"""
import argparse
import json
import plistlib
import re
import sys

KEY_LINE = re.compile(r"""^(\s*(?:-\s*)?)api_key:\s*(["']?)(sk-[A-Za-z0-9_\-]{20,})\2\s*(#.*)?$""")
MASTER_LINE = re.compile(r"""^\s*master_key:\s*["']?(?!os\.environ)[^\s"'#]+""")
INDENT = re.compile(r"^(\s*)")


def refuse(message):
    sys.stderr.write("refused: " + message + "\n")
    sys.exit(3)


def read_lines(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read().split("\n")


def write_lines(path, lines):
    text = "\n".join(lines)
    if not text.endswith("\n"):
        text += "\n"
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def write_or_copy(src, out, lines, changed):
    """Write edited lines; if nothing changed, copy the original bytes so an unchanged file never looks changed."""
    if changed:
        write_lines(out, lines)
        return
    with open(src, "rb") as handle:
        raw = handle.read()
    with open(out, "wb") as handle:
        handle.write(raw)


def indent_of(line):
    return len(INDENT.match(line).group(1))


def is_blank_or_comment(line):
    stripped = line.strip()
    return stripped == "" or stripped.startswith("#")


def env_line_re(name):
    """A line that sets NAME to a literal key: `NAME: v`, `- NAME=v`, `NAME=v`, `export NAME=v`, optionally quoted."""
    return re.compile(
        r"""^\s*(?:-\s*)?(?:export\s+)?["']?%s["']?\s*[:=]\s*(["']?)(sk-[A-Za-z0-9_\-]{20,})\1["']?\s*(#.*)?$""" % re.escape(name)
    )


def cmd_key_find(args):
    """Find the one literal provider key across several files. Exit 1: none. Exit 3: files disagree.
    Prints the file names that hold it, or the key itself only with --print-key."""
    pattern = env_line_re(args.env_var)
    found = {}
    for path in args.files:
        try:
            with open(path, encoding="utf-8", errors="replace") as handle:
                lines = handle.read().split("\n")
        except OSError:
            continue
        for line in lines:
            m = KEY_LINE.match(line)
            value = m.group(3) if m else None
            if value is None:
                m = pattern.match(line)
                value = m.group(2) if m else None
            if value is not None:
                found.setdefault(value, [])
                if path not in found[value]:
                    found[value].append(path)
    if not found:
        sys.exit(1)
    if len(found) > 1:
        for n, (_, paths) in enumerate(found.items(), 1):
            sys.stderr.write("refused: key %s is in: %s\n" % ("AB"[n - 1] if n <= 2 else n, ", ".join(paths)))
        sys.stderr.write("refused: the files hold different literal keys; decide which is current, then rerun\n")
        sys.exit(3)
    value, paths = next(iter(found.items()))
    sys.stdout.write(value if args.print_key else "found in: " + ", ".join(paths))


def cmd_env_edit(args):
    pattern = env_line_re(args.env_var)
    lines = read_lines(args.file)
    kept = [line for line in lines if not pattern.match(line)]
    removed = len(lines) - len(kept)
    write_or_copy(args.file, args.out, kept, removed > 0)
    if removed:
        print("change: %s: remove %d literal %s line(s) (value not shown)" % (args.file, removed, args.env_var))


def continues(line, child):
    """True while a line still belongs to a key written at indent `child` (list items may sit at the key's indent)."""
    here = indent_of(line)
    return here > child or (here == child and line.lstrip().startswith("-"))


ANY_KEY = re.compile(r"""api_key["']?\s*:\s*["']?sk-[A-Za-z0-9_\-]{20,}""")


def check_shapes(lines):
    for line in lines:
        if ANY_KEY.search(line) and not KEY_LINE.match(line):
            refuse("a literal api_key is written in a form this script will not rewrite (flow style, inline or commented out); move or delete it by hand")


def config_keys(lines):
    return [m.group(3) for m in (KEY_LINE.match(line) for line in lines) if m]


def cmd_config_key(args):
    all_lines = read_lines(args.file)
    check_shapes(all_lines)
    keys = set(config_keys(all_lines))
    if len(keys) > 1:
        refuse("more than one distinct literal api_key; move them by hand")
    if args.print_key and keys:
        sys.stdout.write(next(iter(keys)))
    sys.exit(0 if keys else 1)


def cmd_config_edit(args):
    lines = read_lines(args.file)
    check_shapes(lines)
    if len({k for k in config_keys(lines)}) > 1:
        refuse("more than one distinct literal api_key; move them by hand")
    changes = []
    replaced = 0
    for i, line in enumerate(lines):
        m = KEY_LINE.match(line)
        if m:
            lines[i] = m.group(1) + "api_key: os.environ/" + args.env_var
            replaced += 1
    if replaced:
        changes.append("config: replace %d literal api_key value(s) with os.environ/%s (value not shown)" % (replaced, args.env_var))
    pattern = env_line_re(args.env_var)
    removed = 0
    i = 0
    while i < len(lines):
        if not pattern.match(lines[i]):
            i += 1
            continue
        here = indent_of(lines[i])
        parent = next((j for j in range(i - 1, -1, -1) if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) < here), None)
        del lines[i]
        removed += 1
        if parent is not None and re.match(r"""^\s*["']?[\w.\-]+["']?:\s*(#.*)?$""", lines[parent]):
            after = next((j for j in range(parent + 1, len(lines)) if not is_blank_or_comment(lines[j])), None)
            if after is None or indent_of(lines[after]) <= indent_of(lines[parent]):
                changes.append("config: remove now-empty block %s" % lines[parent].strip())
                del lines[parent]
                i = parent
                continue
    if removed:
        changes.append("config: remove %d literal %s line(s); the container gets it from the environment (value not shown)" % (removed, args.env_var))
    if any(MASTER_LINE.match(line) for line in lines):
        print("advisory: master_key is a literal in the config; not changed by this script")

    if args.budget is None and args.duration is None:
        write_or_copy(args.file, args.out, lines, bool(changes))
        for change in changes:
            print("change: " + change)
        return
    if args.budget is None or args.duration is None:
        refuse("--budget and --duration go together")
    try:
        if float(args.budget) <= 0:
            refuse("a budget of zero is not written as max_budget (LiteLLM reads 0 as no budget); use paid-off")
    except ValueError:
        refuse("--budget must be a number")

    # global budget under litellm_settings
    want = {"max_budget": args.budget, "budget_duration": args.duration}
    start = next((i for i, l in enumerate(lines) if re.match(r"^litellm_settings:\s*(#.*)?$", l)), None)
    if start is None:
        if any(re.match(r"^litellm_settings:\s*\S", l) for l in lines):
            refuse("litellm_settings is written in flow style; edit it by hand")
        while lines and lines[-1].strip() == "":
            lines.pop()
        lines += ["", "litellm_settings:", "  max_budget: " + args.budget, "  budget_duration: " + args.duration]
        changes.append("config: add litellm_settings max_budget %s, budget_duration %s" % (args.budget, args.duration))
    else:
        end = len(lines)
        for j in range(start + 1, len(lines)):
            if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) == 0:
                end = j
                break
        while end > start + 1 and is_blank_or_comment(lines[end - 1]):
            end -= 1
        child = next((indent_of(lines[j]) for j in range(start + 1, end) if not is_blank_or_comment(lines[j])), 2)
        pad = " " * child
        for key, value in want.items():
            pattern = re.compile(r"^" + pad + re.escape(key) + r":\s*(\S+?)\s*(#.*)?$")
            found = next((j for j in range(start + 1, end) if pattern.match(lines[j])), None)
            if found is None:
                lines.insert(end, "%s%s: %s" % (pad, key, value))
                end += 1
                changes.append("config: add litellm_settings %s: %s" % (key, value))
                continue
            current = pattern.match(lines[found]).group(1).strip("\"'")
            same = False
            try:
                same = float(current) == float(value) if key == "max_budget" else current == value
            except ValueError:
                same = False
            if not same:
                lines[found] = "%s%s: %s" % (pad, key, value)
                changes.append("config: set litellm_settings %s: %s (was %s)" % (key, value, current))
    write_or_copy(args.file, args.out, lines, bool(changes))
    for change in changes:
        print("change: " + change)


def cmd_compose_edit(args):
    lines = read_lines(args.file)
    services = next((i for i, l in enumerate(lines) if re.match(r"^services:\s*(#.*)?$", l)), None)
    if services is None:
        refuse("no top-level services: key in the compose file")
    svc_indent = next((indent_of(lines[j]) for j in range(services + 1, len(lines)) if not is_blank_or_comment(lines[j])), None)
    if svc_indent is None:
        refuse("services: is empty")
    heads = [j for j in range(services + 1, len(lines)) if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) == svc_indent and lines[j].strip().endswith(":")]
    block = None
    for n, head in enumerate(heads):
        stop = heads[n + 1] if n + 1 < len(heads) else len(lines)
        limit = stop
        for j in range(head + 1, stop):
            if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) < svc_indent:
                limit = j
                break
        if any(re.match(r"^\s*container_name:\s*[\"']?%s[\"']?\s*(#.*)?$" % re.escape(args.container), lines[j]) for j in range(head + 1, limit)):
            block = (head, limit)
            break
    if block is None:
        refuse("no service with container_name: %s" % args.container)
    head, limit = block
    name = lines[head].strip().rstrip(":")
    print("service: " + name)
    changes = []
    child = next((indent_of(lines[j]) for j in range(head + 1, limit) if not is_blank_or_comment(lines[j])), svc_indent + 2)
    pad = " " * child

    # ports: bind host port 4000 to 127.0.0.1 only
    ports_at = next((j for j in range(head + 1, limit) if re.match(r"^" + pad + r"ports:\s*(#.*)?$", lines[j])), None)
    if ports_at is None:
        refuse("service %s has no ports: list; nothing to bind" % name)
    seen = False
    for j in range(ports_at + 1, limit):
        if is_blank_or_comment(lines[j]):
            continue
        if not continues(lines[j], child):
            break
        m = re.match(r"^(\s*-\s*)([\"']?)(?:(\d{1,3}(?:\.\d{1,3}){3}):)?4000:(\d+)(/\w+)?\2\s*(#.*)?$", lines[j])
        if not m:
            continue
        seen = True
        if m.group(3) == "127.0.0.1":
            continue
        lines[j] = "%s%s127.0.0.1:4000:%s%s%s" % (m.group(1), m.group(2), m.group(4), m.group(5) or "", m.group(2))
        changes.append("compose: bind host port 4000 to 127.0.0.1 (was %s)" % (m.group(3) or "all interfaces"))
    if not seen:
        refuse("no short-syntax 4000:<port> mapping found under ports:; edit it by hand")

    # environment: pass the variable through from the host environment, never a value
    env_at = next((j for j in range(head + 1, limit) if re.match(r"^" + pad + r"environment:\s*(#.*)?$", lines[j])), None)
    if env_at is None:
        if any(re.match(r"^" + pad + r"environment:\s*\S", lines[j]) for j in range(head + 1, limit)):
            refuse("environment: is written inline; edit it by hand")
        last = max(j for j in range(head, limit) if not is_blank_or_comment(lines[j]))
        lines[last + 1:last + 1] = [pad + "environment:", pad + "  - " + args.env_var]
        changes.append("compose: add environment pass-through %s (no value)" % args.env_var)
    else:
        items = [j for j in range(env_at + 1, limit) if not is_blank_or_comment(lines[j])]
        run = []
        for j in items:
            if not continues(lines[j], child):
                break
            run.append(j)
        if not run:
            refuse("environment: block is empty or unusual; edit it by hand")
        is_list = lines[run[0]].lstrip().startswith("-")
        var = re.escape(args.env_var)
        done = False
        for j in run:
            if is_list:
                m = re.match(r"^(\s*-\s*)([\"']?)" + var + r"(?:=.*)?\2\s*(#.*)?$", lines[j])
                if m:
                    done = True
                    if "=" in lines[j]:
                        lines[j] = "%s%s%s" % (m.group(1), m.group(2), args.env_var) + m.group(2)
                        changes.append("compose: replace literal %s value with pass-through (value not shown)" % args.env_var)
            else:
                m = re.match(r"^(\s*)" + var + r":\s*(.*)$", lines[j])
                if m:
                    done = True
                    if m.group(2).strip() not in ("", "~", "null"):
                        lines[j] = "%s%s:" % (m.group(1), args.env_var)
                        changes.append("compose: replace literal %s value with pass-through (value not shown)" % args.env_var)
        if not done:
            ipad = " " * indent_of(lines[run[0]])
            lines.insert(run[-1] + 1, ipad + ("- " + args.env_var if is_list else args.env_var + ":"))
            changes.append("compose: add environment pass-through %s (no value)" % args.env_var)
    write_or_copy(args.file, args.out, lines, bool(changes))
    for change in changes:
        print("change: " + change)


def cmd_plist_edit(args):
    with open(args.file, "rb") as handle:
        data = plistlib.load(handle)
    program = data.get("ProgramArguments")
    if not isinstance(program, list) or not program:
        refuse("plist has no ProgramArguments")
    print("docker: " + program[0] if program[0].endswith("/docker") else "docker: ")
    changes = []
    if program != [args.launcher]:
        data["ProgramArguments"] = [args.launcher]
        changes.append("plist: ProgramArguments -> [%s] (was %s)" % (args.launcher, " ".join(program)))
    with open(args.out, "wb") as handle:
        plistlib.dump(data, handle, fmt=plistlib.FMT_XML)
    for change in changes:
        print("change: " + change)


INTEREST = re.compile(r"api_key|API_KEY|master_key|sk-|OPENAI", re.IGNORECASE)
LINE = re.compile(r"""^\s*(?:-\s*)?["']?(?P<name>[A-Za-z_][A-Za-z0-9_.\-]*)["']?\s*[:=]\s*(?P<value>.*)$""")
ENV_NAME = re.compile(r"^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$")  # SCREAMING_SNAKE with an underscore, so a bare token is never a "name"
PLAIN_NAMES = {"api_key", "master_key", "api_base", "openai_api_key", "litellm_master_key", "litellm_api_key"}
MAX_NAME = 40
VAR_REF = re.compile(r"^\$\{?(?P<name>[A-Za-z_][A-Za-z0-9_]*)(?P<rest>:?[-=?+].*)?\}?$")


def describe(value):
    """Classify a value. Prints only a fixed phrase, a length, or a strict upper-case variable name; never the value."""
    v = re.sub(r"\s+#.*$", "", value.replace("\r", "").strip()).strip().strip("\"'")
    if v.startswith("os.environ/") and ENV_NAME.match(v[len("os.environ/"):]) and len(v) <= MAX_NAME + 11:
        return "<os.environ reference: %s>" % v[len("os.environ/"):]
    m = VAR_REF.match(v)
    if m and ENV_NAME.match(m.group("name")) and len(m.group("name")) <= MAX_NAME:
        if m.group("rest"):
            return "<variable reference %s with a default, default hidden>" % m.group("name")
        return "<variable reference: %s>" % m.group("name")
    if re.match(r"^sk-[A-Za-z0-9_\-]{20,}$", v):
        return "<KEY-SHAPED LITERAL, value hidden>"
    if "sk-" in v:
        return "<contains an sk- string, value hidden>"
    return "<other value, hidden>"


def cmd_diagnose(args):
    """Print where key-like settings live. Allowlist output: file, line, a plain key name, and a class. Never a value."""
    for path in args.files:
        try:
            with open(path, encoding="utf-8", errors="replace") as handle:
                lines = handle.read().split("\n")
        except OSError:
            print("%s: not readable or absent" % path)
            continue
        found = False
        for number, line in enumerate(lines, 1):
            if line.strip().startswith("#") or not INTEREST.search(line):
                continue
            found = True
            m = LINE.match(line)
            name = m.group("name") if m else ""
            known = name.lower() in PLAIN_NAMES or (ENV_NAME.match(name) is not None and len(name) <= MAX_NAME)
            if m:
                print("%s:%d: %s = %s" % (path, number, name if known else "<other key name>", describe(m.group("value"))))
            else:
                print("%s:%d: (key-like line, shape not parsed; everything hidden)" % (path, number))
        if not found:
            print("%s: no api_key / master_key / sk- / OPENAI lines" % path)


# ---- budget 0 (arcadia local) ---------------------------------------------------------------------
# LiteLLM skips its global budget check when max_budget is 0 (it only checks max_budget > 0), so a zero
# budget is never written as max_budget: 0. Instead every paid model leaves model_list and waits in a
# parked file beside the config; only models served from this machine stay. A model is local only when
# its api_base names this machine; a model with no api_base goes to a provider and is paid.
LOCAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]", "host.docker.internal"}
API_BASE = re.compile(r"""^\s*(?:-\s*)?api_base:\s*(["']?)([^"'#\s]+)\1\s*(#.*)?$""")
MODEL_NAME = re.compile(r"""^\s*(?:-\s*)?model_name:\s*(["']?)([^"'#]+?)\1\s*(#.*)?$""")
PARKED_HEADER = [
    "# Paid models parked by `arcadia local budget 0`. LiteLLM does not read this file.",
    "# `arcadia local budget <USD>` puts them back. Do not edit by hand.",
    "parked_models:",
]


def top_block(lines, key):
    """(start, end) of a top-level `key:` block; end is exclusive and excludes trailing blank/comment lines."""
    start = next((i for i, l in enumerate(lines) if re.match(r"^%s:\s*(#.*)?$" % re.escape(key), l)), None)
    if start is None:
        if any(re.match(r"^%s:\s*\S" % re.escape(key), l) for l in lines):
            refuse("%s is written in flow style; this tool will not guess at it" % key)
        return None
    end = len(lines)
    for j in range(start + 1, len(lines)):
        if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) == 0:
            end = j
            break
    while end > start + 1 and is_blank_or_comment(lines[end - 1]):
        end -= 1
    return start, end


def model_items(lines):
    """[(start, end, indent)] for each `- ` item directly under model_list."""
    block = top_block(lines, "model_list")
    if block is None:
        return []
    start, end = block
    first = next((j for j in range(start + 1, end) if not is_blank_or_comment(lines[j])), None)
    if first is None:
        return []
    if not lines[first].lstrip().startswith("-"):
        refuse("model_list is not a block list; this tool will not guess at it")
    item_indent = indent_of(lines[first])
    heads = [j for j in range(first, end) if not is_blank_or_comment(lines[j]) and indent_of(lines[j]) == item_indent and lines[j].lstrip().startswith("-")]
    items = []
    for n, head in enumerate(heads):
        stop = heads[n + 1] if n + 1 < len(heads) else end
        while stop > head + 1 and is_blank_or_comment(lines[stop - 1]):
            stop -= 1
        items.append((head, stop, item_indent))
    return items


def item_name(lines):
    for line in lines:
        m = MODEL_NAME.match(line)
        if m:
            return m.group(2).strip()
    return "<unnamed>"


def item_is_paid(lines):
    for line in lines:
        m = API_BASE.match(line)
        if m:
            host = re.sub(r"^[a-z]+://", "", m.group(2)).split("/")[0]
            host = host.rsplit(":", 1)[0] if host.count(":") == 1 else host
            return host not in LOCAL_HOSTS
    return True


def dedent(lines, n):
    return [l[n:] if l[:n].strip() == "" else l.lstrip() for l in lines]


def read_parked(path):
    """Parked items as lists of lines dedented to column 0. A missing file is no parked models."""
    try:
        lines = read_lines(path)
    except FileNotFoundError:
        return []
    items, current = [], None
    for line in lines:
        if line.startswith("#") or line.strip() == "" and current is None or line.startswith("parked_models:"):
            continue
        if line.startswith("  - "):
            current = [line[2:]]
            items.append(current)
        elif current is not None:
            current.append(line[2:] if line.startswith("  ") else line)
    for item in items:
        while item and item[-1].strip() == "":
            item.pop()
    return items


def strip_budget(lines, changes):
    block = top_block(lines, "litellm_settings")
    if block is None:
        return lines
    start, end = block
    keep = []
    for j in range(start + 1, end):
        if re.match(r"^\s+(max_budget|budget_duration):", lines[j]):
            changes.append("config: remove litellm_settings %s (budget 0 is enforced by parking paid models)" % lines[j].strip().split(":")[0])
        else:
            keep.append(lines[j])
    if all(is_blank_or_comment(l) for l in keep):
        changes.append("config: remove the now-empty litellm_settings block")
        out = lines[:start] + lines[end:]
        while len(out) > 1 and out[-1].strip() == "" and out[-2].strip() == "":
            out.pop()
        return out
    return lines[:start + 1] + keep + lines[end:]


def cmd_budget_read(args):
    lines = read_lines(args.file)
    models = [{"name": item_name(lines[s:e]), "paid": item_is_paid(lines[s:e])} for s, e, _ in model_items(lines)]
    settings = {}
    block = top_block(lines, "litellm_settings")
    if block is not None:
        for j in range(block[0] + 1, block[1]):
            m = re.match(r"^\s+(max_budget|budget_duration):\s*([^#\s]+)", lines[j])
            if m:
                settings[m.group(1)] = m.group(2).strip("\"'")
    parked = [item_name(item) for item in read_parked(args.parked)] if args.parked else []
    print(json.dumps({
        "maxBudget": settings.get("max_budget"),
        "budgetDuration": settings.get("budget_duration"),
        "models": models,
        "parked": parked,
    }))


def cmd_paid_off(args):
    lines = read_lines(args.file)
    check_shapes(lines)
    changes = []
    parked = read_parked(args.parked)
    moved = []
    for s, e, indent in reversed(model_items(lines)):
        item = lines[s:e]
        if not item_is_paid(item):
            continue
        if any(KEY_LINE.match(l) for l in item):
            refuse("paid model %s holds a literal api_key; move it to the keychain first (arcadia local key set)" % item_name(item))
        moved.insert(0, dedent(item, indent))
        del lines[s:e]
    for item in moved:
        changes.append("config: park paid model %s (not served while the budget is 0)" % item_name(item))
    lines = strip_budget(lines, changes)
    all_parked = parked + moved
    out = list(PARKED_HEADER)
    for item in all_parked:
        out += ["  " + l if l.strip() else "" for l in item]
    write_lines(args.parked_out, out)
    write_or_copy(args.file, args.out, lines, bool(changes))
    for change in changes:
        print("change: " + change)


def cmd_paid_on(args):
    lines = read_lines(args.file)
    parked = read_parked(args.parked)
    changes = []
    if parked:
        items = model_items(lines)
        if items:
            at, indent = items[-1][1], items[-1][2]
        else:
            block = top_block(lines, "model_list")
            if block is None:
                lines = ["model_list:"] + lines
                block = (0, 1)
            at, indent = block[1], 2
        add = []
        for item in parked:
            add += [" " * indent + l if l.strip() else "" for l in item]
            changes.append("config: serve paid model %s again" % item_name(item))
        lines[at:at] = add
    write_or_copy(args.file, args.out, lines, bool(changes))
    for change in changes:
        print("change: " + change)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("config-key")
    p.add_argument("file")
    p.add_argument("--print-key", action="store_true")
    p.set_defaults(fn=cmd_config_key)
    p = sub.add_parser("key-find")
    p.add_argument("files", nargs="+")
    p.add_argument("--env-var", required=True)
    p.add_argument("--print-key", action="store_true")
    p.set_defaults(fn=cmd_key_find)
    p = sub.add_parser("env-edit")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--env-var", required=True)
    p.set_defaults(fn=cmd_env_edit)
    p = sub.add_parser("diagnose")
    p.add_argument("files", nargs="+")
    p.set_defaults(fn=cmd_diagnose)
    p = sub.add_parser("config-edit")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--env-var", required=True)
    p.add_argument("--budget")
    p.add_argument("--duration")
    p.set_defaults(fn=cmd_config_edit)
    p = sub.add_parser("budget-read")
    p.add_argument("file")
    p.add_argument("--parked")
    p.set_defaults(fn=cmd_budget_read)
    p = sub.add_parser("paid-off")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--parked", required=True)
    p.add_argument("--parked-out", required=True)
    p.set_defaults(fn=cmd_paid_off)
    p = sub.add_parser("paid-on")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--parked", required=True)
    p.set_defaults(fn=cmd_paid_on)
    p = sub.add_parser("compose-edit")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--container", required=True)
    p.add_argument("--env-var", required=True)
    p.set_defaults(fn=cmd_compose_edit)
    p = sub.add_parser("plist-edit")
    p.add_argument("file")
    p.add_argument("out")
    p.add_argument("--launcher", required=True)
    p.set_defaults(fn=cmd_plist_edit)
    args = parser.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
