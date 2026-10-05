# Gera public/engine/maia2-rapid.int8.onnx a partir dos pesos oficiais do Maia-2 (MIT, github.com/CSSLab/maia2).
# uv venv --python 3.12 && uv pip install maia2 onnx && .venv/bin/python scripts/maia2-export.py
# Pesos em int8 por blocos de 32 ao longo da dimensão somada (DequantizeLinear, opset 21): as contas continuam em float32.
import io, numpy as np, onnx, torch
from onnx import helper, numpy_helper as nh, version_converter
from maia2 import model as M

BLOCK = 32
OUT = 'public/engine/maia2-rapid.int8.onnx'


class Net(torch.nn.Module):
    """Só o lance e o valor (a cabeça de informação lateral não se usa)."""
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, board, elo_self, elo_oppo):
        move, _, value = s.m(board, elo_self, elo_oppo)
        return move, value


net = Net(M.from_pretrained(type='rapid', device='cpu').eval()).eval()
buf = io.BytesIO()
torch.onnx.export(net, (torch.zeros(1, 18, 8, 8), torch.tensor([5]), torch.tensor([5])), buf,
                  input_names=['board', 'elo_self', 'elo_oppo'], output_names=['logits_move', 'value'],
                  dynamic_axes={k: {0: 'n'} for k in ['board', 'elo_self', 'elo_oppo', 'logits_move', 'value']},
                  opset_version=17, dynamo=False)
m = version_converter.convert_version(onnx.load_from_string(buf.getvalue()), 21)
g = m.graph
inits = {i.name: i for i in g.initializer}
todo = {}
for n in g.node:
    if n.op_type in ('MatMul', 'Conv', 'Gemm') and n.input[1] in inits and np.prod(inits[n.input[1]].dims) >= 4096:
        tb = next((a.i for a in n.attribute if a.name == 'transB'), 0)
        todo[n.input[1]] = {'MatMul': 0, 'Conv': 1, 'Gemm': 1 if tb else 0}[n.op_type]  # eixo somado
deq = []
for name, axis in todo.items():
    w = nh.to_array(inits[name])
    if w.shape[axis] % BLOCK: continue
    g.initializer.remove(inits[name])
    shp = list(w.shape); shp[axis:axis + 1] = [w.shape[axis] // BLOCK, BLOCK]
    scale = (np.abs(w.reshape(shp)).max(axis=axis + 1) / 127).astype(np.float32)
    scale[scale == 0] = 1
    q = np.clip(np.round(w.reshape(shp) / np.expand_dims(scale, axis + 1)), -127, 127).astype(np.int8).reshape(w.shape)
    g.initializer.extend([nh.from_array(q, name + '_q'), nh.from_array(scale, name + '_s')])
    deq.append(helper.make_node('DequantizeLinear', [name + '_q', name + '_s'], [name], axis=axis, block_size=BLOCK))
for n in reversed(deq): g.node.insert(0, n)
onnx.checker.check_model(m)
onnx.save(m, OUT)
