@echo off
rem Agenda a sincronizacao automatica no Windows: a cada 2 horas, comecando 07:00.
rem Rode este arquivo UMA vez (duplo clique). Para mudar o intervalo, edite /MO abaixo
rem (/MO 2 = a cada 2 horas; /MO 1 = a cada hora).
schtasks /Create /F /SC HOURLY /MO 2 /ST 07:00 /TN "GranVendas Sincronizacao" /TR "\"%~dp0sincronizar.bat\""
if %errorlevel%==0 (
  echo.
  echo Tarefa criada! A sincronizacao roda a cada 2 horas, a partir das 07:00.
  echo O resultado de cada rodada fica em sincronizacao.log nesta pasta.
) else (
  echo.
  echo Nao consegui criar a tarefa. Tente clicar com o botao direito e "Executar como administrador".
)
pause
