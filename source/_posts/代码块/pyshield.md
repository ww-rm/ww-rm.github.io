---
title: 对 Python 脚本进行简单的加密保护
categories:
  - "代码块"
tags:
  - "源代码保护"
  - "ChatGPT"
  - "Python"
date: 2026-12-12 20:56:52
---

最近向对一些 Python 文件源代码进行加密保护, 达到只有输入密码才能运行某个脚本的效果. 和 ChatGPT 交互了一下, 直接就秒出了, 这里仅留个记录, 毕竟也不是自己写的.

PS: 现在 AI 是真的好用啊, 真成许愿机了, 只要哐哐扔硬币, 就能出来以前十天半个月才能写出来的东西.

<!-- more -->

## 提示词

这里贴一下喂给 ChatGPT 的提示词, 就是用的网页版, 开思考模式, 直出, 也没修饰什么内容.

```markdown
帮我按以下要求完成代码实现
---
# pyshield.py

## 基本概念

这个脚本用于将给定的 Python 脚本 A 进行加密, 并输出加密后的新 Python 脚本文件 B.

脚本 B 相当于是脚本 A 的加壳版本, 运行脚本 B 时, 使用方式和脚本 A 需要完全一致, 也就是原样接收输入并原样提供给脚本 A.

但是在运行脚本 B 后, 首先使用无回显的输入方式要求用户输入运行密码, 如果未提供密码或者密码错误, 需要输出用户提示信息, 提示用户该脚本需要输入正确的密码以运行.

## 具体要求

该脚本以及输出的脚本 B 需要兼容 python3.7, 且仅引用自身的标准库, 对于输入的脚本 A 不做要求, 原样运行得到输出或者报错即可.

对于输入的脚本 A, 需要判断其是一个合法的 Python 脚本 (只判断语法合法, 语法规范按照运行该脚本的 Python 版本决定), 只允许加密 Python 脚本.

对输入的脚本 A 需要做代码压缩, 即保持原代码逻辑完全不变的情况下, 压缩变量名和空白字符, 以及删除注释和文档字符串, 减小体积.

对于输出的最终脚本 B 的内容, 还需要进一步压缩并用 base 编码整个脚本, 也就是脚本 B 最后直接可见的内容形式应当是通过 base 解码解压一段内容, 然后再 exec 它.

为了让代码更紧凑一点，使用base85而不是64，并且使用单空格缩进，但是对于该脚本，依然使用常规的4空格缩进.

也就是从脚本 A 到脚本 B, 需要经过两次混淆, 第一次是带密码的混淆, 用于授权运行脚本 A 的原内容, 第二次混淆是普通混淆, 用于隐藏脚本 B 的内容.

对于该脚本和脚本 B 使用的用于脚本 A 的加解密算法, 没有强安全性要求, 在这里规定一个简易算法, 基本原理为异或加密和一个密钥派生函数.
通过用户指定的密码和密钥派生函数, 可以生成密钥流, 随后使用异或对脚本 A 进行加解密.
关于密钥派生函数, 从简即可, 建议使用 hashlib 或者其他标准库, 以用户提供的密码为起点, 依次迭代产生足够使用的密钥字节流, 具体算法不做要求, 但是不要求强安全性, 简单轻量即可.
此处举例 (但是不一定按照这个方式): 1. 仿 RC4 算法或者更简单的方式; 2. 使用 SHA1 等哈希算法作为迭代函数, 首轮输入用户密码, 随后将每一次的哈希结果作为下一轮哈希的输入, 每一轮哈希的输出都是一段密钥流 (可截取一部分).

该脚本有一个位置参数, 指定要加密的文件, 加密后的文件在原文件名的基础上, 例如 script_A.py, 追加后缀变成 script_A.e.py

用户指定的密码通过无回显的方式输入, 并且有二次确认.

脚本里面的提示信息都用英文表示.
```

## 生成的代码

```python
#!/usr/bin/env python3
"""Create password-protected, obfuscated Python script wrappers."""

import argparse
import ast
import base64
import getpass
import hashlib
import hmac
import io
import keyword
import os
import string
import symtable
import sys
import tokenize
import zlib


_KDF_ROUNDS = 120000


def _is_string_expr(stmt):
    if not isinstance(stmt, ast.Expr):
        return False
    value = stmt.value
    if isinstance(value, ast.Str):
        return True
    constant_type = getattr(ast, "Constant", None)
    return constant_type is not None and isinstance(value, constant_type) and isinstance(value.value, str)


def _docstring_statements(tree):
    scope_types = (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
    for node in ast.walk(tree):
        if isinstance(node, scope_types) and node.body and _is_string_expr(node.body[0]):
            yield node, node.body[0]


def _ast_column_to_character(source_lines, lineno, column):
    if lineno < 1 or lineno > len(source_lines):
        return column
    line = source_lines[lineno - 1]
    try:
        return len(line.encode("utf-8")[:column].decode("utf-8"))
    except UnicodeDecodeError:
        return column


def _collect_docstring_token_changes(tokens, tree, source):
    """Remove docstring expressions without interfering with __future__ imports."""
    lines = source.splitlines(True)
    changes = {}
    for scope, stmt in _docstring_statements(tree):
        start = (
            stmt.lineno,
            _ast_column_to_character(lines, stmt.lineno, stmt.col_offset),
        )
        first = None
        for index, tok in enumerate(tokens):
            if tok.start == start and tok.type not in (tokenize.INDENT, tokenize.DEDENT):
                first = index
                break
        if first is None:
            continue

        # A docstring may be wrapped in parentheses and/or consist of adjacent
        # string literals. Consume only that expression, not later semicolon-
        # separated statements on the same physical line.
        index = first
        depth = 0
        saw_string = False
        consumed = []
        while index < len(tokens):
            tok = tokens[index]
            if tok.type in (tokenize.NL, tokenize.COMMENT):
                index += 1
                continue
            if tok.type == tokenize.OP and tok.string == "(" and not saw_string:
                depth += 1
                consumed.append(index)
                index += 1
                continue
            if tok.type == tokenize.STRING:
                saw_string = True
                consumed.append(index)
                index += 1
                continue
            if tok.type == tokenize.OP and tok.string == ")" and saw_string and depth > 0:
                consumed.append(index)
                depth -= 1
                index += 1
                if depth == 0:
                    break
                continue
            break

        if not saw_string:
            continue
        # Remove the semicolon that separates an inline docstring from the
        # next simple statement; a leading semicolon is not valid Python.
        next_index = index
        while next_index < len(tokens) and tokens[next_index].type in (tokenize.NL, tokenize.COMMENT):
            next_index += 1
        if next_index < len(tokens) and tokens[next_index].type == tokenize.OP and tokens[next_index].string == ";":
            consumed.append(next_index)

        for token_index in consumed:
            changes[token_index] = ""
        if not isinstance(scope, ast.Module) and len(scope.body) == 1:
            changes[first] = "pass"
    return changes


def _contains_nested_scope(body):
    nested_types = (
        ast.FunctionDef,
        ast.AsyncFunctionDef,
        ast.ClassDef,
        ast.Lambda,
        ast.ListComp,
        ast.SetComp,
        ast.DictComp,
        ast.GeneratorExp,
    )
    stack = list(body)
    while stack:
        node = stack.pop()
        if isinstance(node, nested_types):
            return True
        for child in ast.iter_child_nodes(node):
            stack.append(child)
    return False


def _scope_uses_dynamic_locals(body):
    risky_names = {"locals", "vars", "eval", "exec", "dir", "globals"}
    risky_attributes = {
        "_getframe", "currentframe", "stack", "getouterframes", "getinnerframes",
        "f_locals", "settrace", "setprofile",
    }
    stack = list(body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda,
                             ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            continue
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in risky_names:
                return True
        if isinstance(node, ast.Attribute) and node.attr in risky_attributes:
            return True
        for child in ast.iter_child_nodes(node):
            stack.append(child)
    return False


def _function_name_nodes(function_node):
    result = []
    stack = list(function_node.body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda,
                             ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            continue
        if isinstance(node, ast.Name):
            result.append(node)
        for child in ast.iter_child_nodes(node):
            stack.append(child)
    return result


def _find_function_tables(root_table):
    found = {}
    stack = [root_table]
    while stack:
        table = stack.pop()
        for child in table.get_children():
            if child.get_type() == "function":
                key = (child.get_name(), child.get_lineno())
                found.setdefault(key, []).append(child)
            stack.append(child)
    return found


def _short_names(reserved):
    alphabet = string.ascii_lowercase
    length = 1
    while True:
        if length == 1:
            candidates = alphabet
        else:
            candidates = ("".join(chars) for chars in _product(alphabet, length))
        for candidate in candidates:
            if candidate not in reserved and not keyword.iskeyword(candidate):
                reserved.add(candidate)
                yield candidate
        length += 1


def _product(alphabet, length):
    if length == 1:
        for char in alphabet:
            yield (char,)
        return
    for prefix in _product(alphabet, length - 1):
        for char in alphabet:
            yield prefix + (char,)


def _collect_renames(tree, source, tokens):
    """Conservatively shorten function-local names where token edits are safe."""
    try:
        root_table = symtable.symtable(source, "<pyshield>", "exec")
        function_tables = _find_function_tables(root_table)
    except (SyntaxError, ValueError):
        return {}

    token_positions = {}
    reserved = set()
    for index, tok in enumerate(tokens):
        if tok.type == tokenize.NAME:
            token_positions[tok.start] = (index, tok.string)
            reserved.add(tok.string)

    lines = source.splitlines(True)
    generated = _short_names(reserved)
    replacements = {}

    function_nodes = [node for node in ast.walk(tree)
                      if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))]
    for function_node in function_nodes:
        tables = function_tables.get((function_node.name, function_node.lineno), [])
        if len(tables) != 1:
            continue
        table = tables[0]
        body = function_node.body
        if not body or _contains_nested_scope(body) or _scope_uses_dynamic_locals(body):
            continue

        exception_names = set()
        stack = list(body)
        while stack:
            node = stack.pop()
            if isinstance(node, ast.ExceptHandler) and node.name:
                exception_names.add(node.name)
            for child in ast.iter_child_nodes(node):
                stack.append(child)

        eligible = set()
        for symbol in table.get_symbols():
            name = symbol.get_name()
            is_nonlocal = getattr(symbol, "is_nonlocal", lambda: False)()
            if (symbol.is_local() and not symbol.is_parameter() and
                    not symbol.is_imported() and not symbol.is_global() and
                    not is_nonlocal and name not in exception_names and
                    not (name.startswith("__") and name.endswith("__"))):
                eligible.add(name)
        if not eligible:
            continue

        occurrences = {name: [] for name in eligible}
        safe = set(eligible)
        for node in _function_name_nodes(function_node):
            if node.id not in eligible:
                continue
            col = _ast_column_to_character(lines, node.lineno, node.col_offset)
            token_info = token_positions.get((node.lineno, col))
            if token_info is None or token_info[1] != node.id:
                safe.discard(node.id)
            else:
                occurrences[node.id].append(token_info[0])

        for name in sorted(safe):
            if not occurrences[name]:
                continue
            new_name = next(generated)
            for token_index in occurrences[name]:
                replacements[token_index] = new_name

    return replacements


def _needs_space(previous, current):
    if previous is None:
        return False
    prev_type, prev_text = previous
    curr_type, curr_text = current

    literal_types = (tokenize.NAME, tokenize.NUMBER, tokenize.STRING)
    if prev_type in literal_types and curr_type in literal_types:
        if prev_type == tokenize.STRING and curr_type == tokenize.STRING:
            return False
        return True
    if prev_type == tokenize.NUMBER and curr_type == tokenize.OP and curr_text == ".":
        return True
    if prev_type == tokenize.OP and curr_type == tokenize.OP:
        combined = prev_text + curr_text
        multi_ops = {
            "==", "!=", "<=", ">=", "<<", ">>", "**", "//", "+=", "-=",
            "*=", "/=", "%=", "&=", "|=", "^=", ">>=", "<<=", "**=",
            "//=", "...", "->", ":=", "@=", "..", "**", "//", "<<", ">>",
        }
        prefixes = {op[:i] for op in multi_ops for i in range(1, len(op))}
        if combined in multi_ops or combined in prefixes:
            return True
    return False


def _render_minified(tokens, replacements, doc_changes):
    output = []
    previous = None
    indent_level = 0
    at_line_start = True

    for index, tok in enumerate(tokens):
        if tok.type == tokenize.COMMENT or tok.type == tokenize.NL:
            continue
        if tok.type in (tokenize.ENCODING, tokenize.ENDMARKER):
            continue
        if tok.type == tokenize.INDENT:
            indent_level += 1
            at_line_start = True
            previous = None
            continue
        if tok.type == tokenize.DEDENT:
            indent_level = max(0, indent_level - 1)
            at_line_start = True
            previous = None
            continue
        if tok.type == tokenize.NEWLINE:
            if output and not output[-1].endswith("\n"):
                output.append("\n")
            at_line_start = True
            previous = None
            continue

        text = doc_changes.get(index, replacements.get(index, tok.string))
        if text == "":
            continue
        if at_line_start:
            output.append(" " * indent_level)
            at_line_start = False
        elif _needs_space(previous, (tok.type, text)):
            output.append(" ")
        output.append(text)
        previous = (tok.type, text)

    result = "".join(output).strip() + "\n"
    return result


def _compact_source(source, filename):
    tree = ast.parse(source, filename=filename, mode="exec")
    token_list = list(tokenize.generate_tokens(io.StringIO(source).readline))
    doc_changes = _collect_docstring_token_changes(token_list, tree, source)
    replacements = _collect_renames(tree, source, token_list)
    compacted = _render_minified(token_list, replacements, doc_changes)
    try:
        ast.parse(compacted, filename=filename, mode="exec")
    except SyntaxError:
        # Keep the original identifier spelling if a rare tokenizer edge case occurs.
        compacted = _render_minified(token_list, {}, doc_changes)
        ast.parse(compacted, filename=filename, mode="exec")
    return compacted


def _keystream(key, length):
    output = bytearray()
    counter = 0
    while len(output) < length:
        block = hashlib.sha256(key + counter.to_bytes(4, "big")).digest()
        output.extend(block)
        counter += 1
    return bytes(output[:length])


def _encrypt(source_bytes, password):
    salt = os.urandom(16)
    material = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _KDF_ROUNDS, dklen=64
    )
    mac_key, stream_key = material[:32], material[32:]
    stream = _keystream(stream_key, len(source_bytes))
    ciphertext = bytes(left ^ right for left, right in zip(source_bytes, stream))
    tag = hmac.new(mac_key, ciphertext, hashlib.sha256).digest()
    return salt, ciphertext, tag


def _build_loader(source_name, salt, ciphertext, tag):
    salt_text = base64.b85encode(salt).decode("ascii")
    cipher_text = base64.b85encode(ciphertext).decode("ascii")
    tag_text = base64.b85encode(tag).decode("ascii")

    loader = '''import base64,hashlib,hmac,sys,getpass,os
_S=base64.b85decode(%r)
_C=base64.b85decode(%r)
_T=base64.b85decode(%r)
_N=%r
try:
 _P=getpass.getpass("Password: ")
except (EOFError,KeyboardInterrupt):
 print("\\nThis script requires the correct password to run.")
 raise SystemExit(1)
if not _P:
 print("This script requires the correct password to run.")
 raise SystemExit(1)
_M=hashlib.pbkdf2_hmac("sha256",_P.encode("utf-8"),_S,%d,dklen=64)
_K=_M[:32]
_R=_M[32:]
if not hmac.compare_digest(hmac.new(_K,_C,hashlib.sha256).digest(),_T):
 print("This script requires the correct password to run.")
 raise SystemExit(1)
_O=bytearray()
_I=0
while len(_O)<len(_C):
 _O.extend(hashlib.sha256(_R+_I.to_bytes(4,"big")).digest())
 _I+=1
_D=bytes(a^b for a,b in zip(_C,_O))
_F=sys.argv[0] if sys.argv else _N
_Q=os.path.dirname(_F)
_F=os.path.join(_Q,_N) if _Q else _N
if sys.argv:
 sys.argv[0]=_F
globals()["__file__"]=_F
exec(compile(_D.decode("utf-8"),_F,"exec"),globals(),globals())
''' % (salt_text, cipher_text, tag_text, source_name, _KDF_ROUNDS)
    return loader


def _make_stub(loader_source, output_filename):
    compressed = zlib.compress(loader_source.encode("utf-8"), 9)
    encoded = base64.b85encode(compressed)
    return (
        "import base64,zlib;exec(compile(zlib.decompress(base64.b85decode(" +
        repr(encoded) + ")),__file__,'exec'))\n"
    )


def _output_path(input_path):
    if input_path.lower().endswith(".py"):
        return input_path[:-3] + ".e.py"
    return input_path + ".e.py"


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Create a password-protected Python script wrapper."
    )
    parser.add_argument("script", help="Python script to protect")
    args = parser.parse_args(argv)

    input_path = args.script
    if not os.path.isfile(input_path):
        parser.error("input file does not exist: %s" % input_path)

    try:
        with tokenize.open(input_path) as handle:
            source = handle.read()
        # Syntax validation uses the Python version running pyshield.py.
        ast.parse(source, filename=input_path, mode="exec")
    except (SyntaxError, UnicodeError, LookupError) as exc:
        print("Error: input is not a valid Python script: %s" % exc, file=sys.stderr)
        return 2
    except OSError as exc:
        print("Error: cannot read input file: %s" % exc, file=sys.stderr)
        return 2

    try:
        password = getpass.getpass("Set password: ")
        confirmation = getpass.getpass("Confirm password: ")
    except (EOFError, KeyboardInterrupt):
        print("\nError: password entry cancelled.", file=sys.stderr)
        return 2
    if not password:
        print("Error: password must not be empty.", file=sys.stderr)
        return 2
    if password != confirmation:
        print("Error: passwords do not match.", file=sys.stderr)
        return 2

    try:
        compacted = _compact_source(source, input_path)
        salt, ciphertext, tag = _encrypt(compacted.encode("utf-8"), password)
        loader = _build_loader(os.path.basename(input_path), salt, ciphertext, tag)
        result = _make_stub(loader, _output_path(input_path))
        output_path = _output_path(input_path)
        with open(output_path, "w", encoding="ascii", newline="\n") as handle:
            handle.write(result)
    except (OSError, SyntaxError, tokenize.TokenError, ValueError) as exc:
        print("Error: failed to build protected script: %s" % exc, file=sys.stderr)
        return 2

    print("Protected script written to: %s" % output_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())

```

## 使用效果

输入脚本:

```python
# 一个测试脚本

from argparse import ArgumentParser


def main():
    parser = ArgumentParser("It's a hello world test script.")
    parser.add_argument("-n", "--name", default="ww-rm")
    args = parser.parse_args()
    print(f"Hello, world! Dear {args.name}!")


if __name__ == "__main__":
    main()

```

使用密码 `1234` 保护后输出脚本:

```python
import base64,zlib;exec(compile(zlib.decompress(base64.b85decode(b'c-pm8TU+8t5Pi?Dh#AoihI|kNRLBm9FlNFXMA4O|lQc=VB(b}Z%Z&W?Z4k%V@0-WnJfy2DRp*?lu8u#CLc&A~QJg(jJVd>jZz<j!*$Q1##l<W_lqw+=U{`;SQmu=OgYD44;Pk}F-fb3|F^<BA_TXpROx`-DvH;6}h^^#)9JkD3#~jK>ueC>eQm)lNd}_?rrK1wQ7>$P7!rkOk*OP%9_P6q7-00IUWo&K-l;)BRxx7qd=3mh^zlq|Ojtir1qmnU~`SWFPvf51VqX)YXEW>m;9@BHN&WLW1@$zDpa<5shM6`D5TiEFKwVd|gbqa57En(qr@IIT!m>tvgCRxC?dAGE&H|BI*s#iNW+w4b`9_$6jP}j@$F$;>f!@{JwZL}U+c|2(8>24!)eb)rC+dRHb|NQHA9`#2z%!*Y4H+EO`VvEL-e9h$FW+${*vPLWC<^G3ZwCmsPdZ*S-(^@Pz0^g6i?&Dxnd?=2(gA;VQI9trgN(b>>D|>%vW$V%mR<JdE>|eeep^Wh*(Xp3(_a=!e%~3WN;HcJkO~~OczoDNZHCmqvjI6H&5w`Thp{j=!NG<+ehQzrNC0W2L8%In8m1ea<NJtbDudNUf#|RiEWDzl$!$ian7?A!BdY(^3Y7?L55d5<638o_RuxN*bV4I220bFFENEU(0DMW&NipB1lGCZ%Wd<Igo;E%;1WL)1T`hSKE>-u4|)ySGUV-4;m97xndS|%$gu%+T)-&$$G#)%6_R$y02X-WPl&UA(YJ$ue!OdZyruF~4G06RM~tzA8T2;U*9b~uj^!O-ztOc~hw0=xv!RABkzda3WUvU-T(WIg%+sJf|JYlaaaXbt$*(38T_^JiG(1p(NU3;VUa<AzNYuNV#-@Nba-cFv%ovJmc|C^%On%XcODQ#>b!#+jZH;EnzsgNBwk4vB~qOY{SA<42rC;e1>}Rp-AI6%qIKDfuk&)_rV6JmUqxh5*}oNYw~2k5iBU%`t%0eddRI68c<rTY(LEhXC8Za(~0)HT}k<!>ZuULJQ3(ke?(7$Gi;?O8XCZg>A4qIqn1SMm^lJ&rzr<(k_OZzc4;6S@;K%#<n;')),__file__,'exec'))

```

## 注意事项

生成完了到实际应用才发现, 虽然我的目标是 "代码保护", 但是这个加密工具实际上从另一个角度来看, 也能说是一个可以用于勒索病毒的加密工具, 毕竟行为差不多, 都是 "把东西加密然后需要密码解密才能得到正确的内容".

并且被加密保护后的脚本, 由于被高强度压缩, 且代码被动态解密后装载执行, 从另一个角度来看, 也像是一种设置了暗号门禁的隐蔽病毒文件, 感觉很容易被杀软误报.

不管是加密工具还是加密后的新脚本, 由于其隐蔽性, 都可以被视为一种 "病毒", 只能说技术是个双刃剑, 攻防转换也只在一瞬间, 慎用慎用.
