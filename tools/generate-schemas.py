#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 sultech
"""Writes the child schemas (Dock, default panel) from their .gschema.xml.in
sources and the main schema.

Usage: tools/generate-schemas.py [SCHEMA_DIR]   (default: schemas/ of the repo)

A source is a gschema file whose keys may be mirrors of keys of the main
schema, org.gnome.shell.extensions.simple-taskbar.gschema.xml:

  <mirrors prefix="default-panel-window-" summary-prefix="Default panel windows: ">
    icon-spacing icon-edge-padding
    <mirror of="icon-size"><default>48</default></mirror>
  </mirrors>
  <mirror name="dock-position" of="panel-position"><summary>Dock screen edge</summary></mirror>

A mirror copies the type and every element of the main key (range,
choices, default, summary, description) under the name of the mirror
(prefix + key unless it names itself), with the summary-prefix before the
summary. Elements inside a mirror replace those of the main key; remove="description"
drops one. Plain <key> elements are copied as they are. The output is
<name>.gschema.xml next to the source, which glib-compile-schemas and
gnome-extensions pack read; git ignores it.
"""

import copy
import pathlib
import sys
# ElementTree is enough here: the script reads only the schema files of this
# repository, never downloaded XML.
import xml.etree.ElementTree as ET

MAIN = 'org.gnome.shell.extensions.simple-taskbar.gschema.xml'
ORDER = ['range', 'choices', 'default', 'summary', 'description']


def mirror_key(main, name, of, overrides=None, summary_prefix='', remove=''):
    if of not in main:
        raise SystemExit(f'generate-schemas: {name} mirrors {of}, which the main schema lacks')
    key = copy.deepcopy(main[of])
    key.set('name', name)
    if summary_prefix and key.find('summary') is not None:
        key.find('summary').text = summary_prefix + key.find('summary').text
    for child in overrides if overrides is not None else []:
        old = key.find(child.tag)
        if old is not None:
            key.remove(old)
        key.append(copy.deepcopy(child))
    for tag in remove.split():
        old = key.find(tag)
        if old is not None:
            key.remove(old)
    children = sorted(key, key=lambda child: ORDER.index(child.tag))
    for child in list(key):
        key.remove(child)
    key.extend(children)
    return key


def expand(schema, main):
    keys = []
    for item in schema:
        if item.tag == 'key':
            keys.append(copy.deepcopy(item))
        elif item.tag == 'mirror':
            keys.append(mirror_key(main, item.get('name'), item.get('of'), item, remove=item.get('remove', '')))
        elif item.tag == 'mirrors':
            prefix = item.get('prefix', '')
            summary_prefix = item.get('summary-prefix', '')
            pieces = [(None, item.text)]
            pieces += [(child, child.tail) for child in item]
            for child, text in pieces:
                if child is not None:
                    of = child.get('of')
                    keys.append(mirror_key(main, child.get('name', prefix + of), of, child,
                        summary_prefix, child.get('remove', '')))
                for of in (text or '').split():
                    keys.append(mirror_key(main, prefix + of, of, summary_prefix=summary_prefix))
        else:
            keys.append(copy.deepcopy(item))
    for child in list(schema):
        schema.remove(child)
    schema.extend(keys)


def main_keys(directory):
    root = ET.parse(directory / MAIN).getroot()
    return {key.get('name'): key for schema in root.iter('schema') for key in schema.findall('key')}


def generate(directory):
    main = main_keys(directory)
    for source in sorted(directory.glob('*.gschema.xml.in')):
        tree = ET.parse(source)
        for schema in tree.getroot().iter('schema'):
            expand(schema, main)
        ET.indent(tree, '  ')
        target = source.with_suffix('')
        text = '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(tree.getroot(), encoding='unicode') + '\n'
        if not target.exists() or target.read_text(encoding='utf-8') != text:
            target.write_text(text, encoding='utf-8')


if __name__ == '__main__':
    root = pathlib.Path(__file__).resolve().parent.parent
    generate(pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'schemas')
