import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { reloadIfOutdated } from './lib/updateCheck'

mount(App, { target: document.getElementById('app')! })
void reloadIfOutdated()
