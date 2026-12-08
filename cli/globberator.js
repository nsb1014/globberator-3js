#!/usr/bin/env node
// globberator: one entry point for the agent loop. Recipe commands print
// deterministic JSON on stdout; errors print {"error": ...} on stderr and
// exit non-zero.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { build, parseArgs, BUILD_USAGE } from './build.js';
import {
  searchParts, describePart, describeRecipe, newRecipe, applyOps, attachItem, surfacePoint, generatorList,
} from '../src/tools/recipeOps.js';

const USAGE = `usage: globberator <command> [args]

  new --out RECIPE.json [--name NAME] [--template quadruped|blank]
  search TERM [--category C] [--host H] [--limit N]
  describe --part ID | --generators | RECIPE.json
  surface RECIPE.json X Y Z
  attach RECIPE.json SHAPE.json --out NEXT.json [--uid UID]
         [--u U --theta DEG --depth D | --bind A,B,T --theta DEG --depth D | --on PART_UID | --on-limb LIMB_UID]
  apply RECIPE.json OPS.json --out NEXT.json
  build RECIPE.json --out DIR [...]          (globberator build --help)
  render RECIPE.json --out DIR [...] | render --glb FILE.glb --out DIR [--lod N]
  video RECIPE.json --out FILE.mp4 [...]`;

const readJSON = async (file) => JSON.parse(await readFile(file, 'utf8'));
const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

async function writeRecipe(file, recipe) {
  await mkdir(path.dirname(path.resolve(file)), { recursive: true });
  await writeFile(file, `${JSON.stringify(recipe, null, 2)}\n`);
}

function need(cond, message) {
  if (!cond) throw Object.assign(new Error(message), { usage: true });
}

function tool(script, argv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '..', 'tools', script), ...argv], { stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

const COMMANDS = {
  async new(args) {
    need(args.out, 'new needs --out RECIPE.json');
    const recipe = newRecipe({ name: args.name || 'Creature', template: args.template || 'quadruped' });
    await writeRecipe(args.out, recipe);
    print({ recipe: args.out, template: args.template || 'quadruped', uids: [...recipe.limbs, ...recipe.parts].map((x) => x.uid) });
  },
  async search(args) {
    need(args._.length, 'search needs a TERM');
    print(searchParts(args._.join(' '), { category: args.category, host: args.host, limit: args.limit ? Number(args.limit) : 15 }));
  },
  async describe(args) {
    if (args.generators) return print(generatorList());
    if (args.part) return print(describePart(String(args.part)));
    need(args._.length === 1, 'describe needs --part ID, --generators or RECIPE.json');
    return print(describeRecipe(await readJSON(args._[0])));
  },
  async surface(args) {
    need(args._.length === 4, 'surface needs RECIPE.json X Y Z');
    const [file, ...xyz] = args._;
    print(surfacePoint(await readJSON(file), xyz.map(Number)));
  },
  async attach(args) {
    need(args._.length === 2 && args.out, 'attach needs RECIPE.json SHAPE.json --out NEXT.json');
    const [recipeFile, shapeFile] = args._;
    const where = {};
    if (args.uid) where.uid = String(args.uid);
    if (args.u !== undefined) where.u = Number(args.u);
    if (args.theta !== undefined) where.theta = Number(args.theta);
    if (args.depth !== undefined) where.depth = Number(args.depth);
    if (args.bind) {
      const [a, b, t] = String(args.bind).split(',');
      where.bind = [a, b, Number(t ?? 0)];
    }
    if (args.on) where.on = String(args.on);
    if (args['on-limb']) where.onLimb = String(args['on-limb']);
    const { recipe, change } = attachItem(await readJSON(recipeFile), await readJSON(shapeFile), where);
    await writeRecipe(args.out, recipe);
    print({ recipe: args.out, ...change });
  },
  async apply(args) {
    need(args._.length === 2 && args.out, 'apply needs RECIPE.json OPS.json --out NEXT.json');
    const ops = await readJSON(args._[1]);
    const { recipe, changes } = applyOps(await readJSON(args._[0]), Array.isArray(ops) ? ops : ops.ops);
    await writeRecipe(args.out, recipe);
    print({ recipe: args.out, changes });
  },
};

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  if (command === 'build') return build(rest);
  if (command === 'render') return tool('render.js', rest);
  if (command === 'video') return tool('video.js', rest);
  const run = COMMANDS[command];
  if (!run) {
    console.error(`unknown command "${command}"\n\n${USAGE}`);
    return 2;
  }
  try {
    await run(parseArgs(rest));
    return 0;
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ error: error.message })}\n`);
    if (error.usage) console.error(`\n${USAGE}`);
    return 1;
  }
}

main().then((code) => process.exit(code), (error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
