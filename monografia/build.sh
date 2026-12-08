#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/work -w /work texlive/texlive:latest \
  sh -c "latexmk -pdf -cd -interaction=nonstopmode -halt-on-error artigo/artigo.tex && latexmk -pdf -interaction=nonstopmode -halt-on-error main.tex"
